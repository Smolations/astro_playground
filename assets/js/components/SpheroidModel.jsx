import React from 'react';
import * as THREE from 'three';

import Specs from '../three/lib/specs';
import Spheroid from '../three/models/spheroid';
import ThreeModel from './ThreeModel';
import QuantScale from '../three/lib/quant-scale';
import util from '../three/util';
import simSettings, { clearBaseEtPerWallSecond } from '../three/lib/sim-settings';
import { exposeForTests } from '../three/lib/test-hook';
import { BodyLod, loadTierSet, lodMonitor, projectedRadiusPx } from '../three/lib/lod';
import { get as getPref } from '../lib/preferences';
import { applyOceanGlint, updateOceanGlint, NO_OCEAN } from '../three/lib/ocean-glint';
import CloudLayer, { hasClouds, loadCloudTier } from '../three/lib/cloud-layer';
import Rings, { applyRingShadow, loadRingTexture, ringsFor } from '../three/lib/rings';
import { SUN_RADIUS_KM, createEclipseUniforms } from '../three/lib/eclipses';
import { AU_KM, createSunlightSettings, falloffFactor, formatIrradiance, addSunlightControls } from '../three/lib/sunlight';


// The isolated single-body view is a showcase, not a physics sim: it's about
// looking at one body on its own. So every body gets the SAME calm baseline
// spin and the SAME fixed axial tilt — framing stays consistent from body to
// body. (Real per-body obliquity + rotation, and satellite tidal-locking, live
// in the system view.) One revolution per this many wall-seconds at 1×; the
// global time scale multiplies it.
const BODY_SPIN_SECONDS_PER_REV = 8;

// Consistent display tilt (deg) for every body's pole — a recognizable "tilted
// globe" lean, identical for all so the polar axis always reads the same angle.
const BODY_DISPLAY_TILT_DEG = 23.4;

// Key-light intensity at 1 AU. The view's brightness mode scales it by the
// body's real distance from the Sun (three/lib/sunlight.js). The default mode
// here is Showcase, so every body is bright on its day side.
const BODY_SUN_INTENSITY = 1;
// A ringed body's key light rises this far above the ring plane, on the
// camera's side. The usual light lies in the display equator (an equinox), so
// it would graze the rings edge-on and leave them black.
const RING_LIGHT_ELEVATION_DEG = 20;
// Heliocentric distance assumed for the Sun's disc (the planet's shadow edge)
// until the real one arrives.
const DEFAULT_SUN_AU = 9.5;
const SUN_SPICE_ID = '10';

// Level of detail (three/lib/lod.js): the near tier's detail maps here, as
// material slot -> texture-record field. The body view opens framed close, so
// it loads the near tier up front (no blurry first frame) and drops tiers only
// if you zoom out. The ocean mask rides in the roughness slot
// (three/lib/ocean-glint.js).
const LOD_OPTIONS = { detail: { normalMap: 'normal', displacementMap: 'displacement', roughnessMap: 'specular' } };
const OPENING_TIER = 'near';

const _axesHelper = Symbol('axesHelper');
const _bodies = Symbol('bodies');
const _body = Symbol('body');
const _orbitals = Symbol('orbitals');


export default class SpheroidModel extends React.Component {

  constructor(props) {
    super(props);

    this.state = {
      loading: true,
    };

    this.openingSet = {};
    this.sunlight = createSunlightSettings('body');
    this.sunAu = null; // real distance from the Sun; null for the Sun itself or if unknown
    this.guiSettings = {};

    const bodyRadii = [
      props.specs.polar_radius,
    ].sort(util.numSort);
    console.log('bodyRadii = %o', bodyRadii);

    const prMin = bodyRadii[0];
    const prMax = bodyRadii[bodyRadii.length - 1];
    const prMinMaxScalar = prMin / prMax;
    const brMin = 0.2;
    const brMax = 5;

    this.bodyType = props.info.type;
    this.bodyScale = {
      min: brMin,
      max: brMax,
    };

    console.log('prMin: %o  |  prMax: %o  |  prMinMaxScalar: %o  |  brMin: %o', prMin, prMax, prMinMaxScalar, brMin);
    const bodyQuantScale = window.bodyQuant = new QuantScale({
      domain: [prMin, prMax],
      range: [Math.max(prMinMaxScalar * brMax, brMin), brMax],
    });

    const bodyScaleFn = (x) => {
      // console.log('body.scale(%o)', x);
      return bodyQuantScale(x);
    }

    this.bodyGroupSpecOpts = {
      mass: { scale: bodyScaleFn },
      volume: { scale: bodyScaleFn },
      density: { scale: bodyScaleFn },
      equatorialRadiusLarge: { scale: bodyScaleFn },
      equatorialRadiusSmall: { scale: bodyScaleFn },
      polarRadius: { scale: bodyScaleFn },
    };
  }


  componentWillUnmount() {
    this.unmounted = true;
    if (this.lod) this.lod.dispose();
    if (this.clouds) this.clouds.dispose();
    if (this.rings) this.rings.dispose();
  }

  // True when the body (and its cloud layer) shows the level of detail its
  // size calls for.
  lodSettled() {
    return (!this.lod || this.lod.settled) && (!this.clouds || this.clouds.lod.settled);
  }

  async componentDidMount() {
    // The showcase view uses a fixed display tilt + uniform spin (no SPICE
    // orientation needed). Clear any base rate a prior system view registered,
    // so the global control drops its real→sim hint — the showcase spin isn't
    // physical time, so the time scale is just a spin-speed multiplier here.
    clearBaseEtPerWallSecond();

    // Texture images are optional; a body with no (or a missing) map simply
    // renders as a bland sphere. Failed loads are left out, never fatal.
    this.openingSet = await loadTierSet(OPENING_TIER, this.props.texture, LOD_OPTIONS);
    this.openingClouds = hasClouds(this.props.texture) ? await loadCloudTier(OPENING_TIER, this.props.texture) : null;
    this.ringSpec = ringsFor(this.props.info && this.props.info.spice_id, this.props.texture);
    this.ringMap = this.ringSpec ? await loadRingTexture(this.props.texture).catch(() => null) : null;

    // Real distance from the Sun, used only by the non-Showcase brightness
    // modes. Best-effort: without it, the view stays in Showcase.
    this.sunAu = await this.fetchSunDistanceAu();
    if (this.sunAu) this.sunlight.readout = formatIrradiance(this.sunAu);

    this.setState({ loading: false });
  }

  // Heliocentric distance (AU) right now, from one Sun-relative state sample.
  async fetchSunDistanceAu() {
    const { info } = this.props;
    const id = info && info.spice_id != null ? String(info.spice_id) : null;
    if (!id || id === SUN_SPICE_ID || this.bodyType === 'star') return null;
    const start = new Date().toISOString().replace(/\.\d+Z$/, '');
    const stop = new Date(Date.now() + 86400 * 1000).toISOString().replace(/\.\d+Z$/, '');
    try {
      const res = await fetch('/api/trajectory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ observer: SUN_SPICE_ID, target: id, start, stop, steps: 2, frame: 'ECLIPJ2000', close: false }),
      });
      if (!res.ok) return null;
      const s = (await res.json()).samples[0];
      const au = Math.hypot(s.x, s.y, s.z) / AU_KM;
      return au > 0 ? au : null;
    } catch (e) {
      return null;
    }
  }

  applyDisplayTilt(body) {
    // Fixed, consistent orientation for the showcase view: put the pole (local
    // +Y) up (+Z), then lean it a constant amount so every body shows the same
    // recognizable axial tilt regardless of its real obliquity.
    const poleUp = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 1)
    );
    const lean = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      THREE.MathUtils.degToRad(BODY_DISPLAY_TILT_DEG)
    );
    body.quaternion.copy(lean).multiply(poleUp);
  }


  configureCamera = (camera) => {
    // A 3/4 hero view from above the equator, with up = ecliptic +Z, so the
    // fixed display tilt reads as a near-vertical polar axis (a globe on a
    // stand) rather than the old near-edge-on framing that left the axis lying
    // closer to horizontal. Distance is keyed to body type for a nice frame.
    const dist = {
      star: this.bodyScale.max * 2.4,
      planet: this.bodyScale.max * 3,
      dwarf_planet: this.bodyScale.max * 3.5,
      satellite: this.bodyScale.max * 5,
    }[this.bodyType] || this.bodyScale.max * 3;
    // Back off far enough to frame a ring system too (its outer edge over the
    // body radius, times the planet framing's own margin).
    const ringScale = this.ringMap ? this.ringSpec.outerKm / this.props.specs.polar_radius : 1;
    const framed = dist * Math.max(1, ringScale * 0.85);

    camera.up.set(0, 0, 1);
    camera.position.set(-framed * 0.35, -framed * 0.82, framed * 0.5);
    camera.lookAt(new THREE.Vector3(0, 0, 0));

    return camera;
  }

  configureGUI = (gui) => {
    this.guiSettings.animate = true;

    // Time scale is a global control (top-center), not a per-view setting.
    gui.add( this.guiSettings, 'animate' ).name('Animate?');
    // gui.add( params, 'lookAt', bodies ).name('Look at:');

    // Same brightness controls as the system view; only the default differs.
    if (this.sunAu) addSunlightControls(gui, this.sunlight);

    gui.open();

    return gui;
  }

  getAxesHelper({ length = 2 } = {}) {
    // x-axis: red, y-axis: green, z-axis: blue
    return new THREE.AxesHelper( length );
  }

  getBody() {
    const { specs } = this.props;

    const body = new Spheroid({
      maps: {},
      specOpts: this.bodyGroupSpecOpts,
      ...specs,
    });

    return body;
  }

  getVernalEquinoxDirectionalLight() {
    const directionalLight = new THREE.DirectionalLight( 0xffffff, BODY_SUN_INTENSITY );
    this.keyLight = directionalLight;

    // enforces initial vernal equinox position
    directionalLight.position.set(-10, 0, 0);
    directionalLight.castShadow = true;

    return directionalLight;
  }

  preRender = ({ scene }) => {
    this[_axesHelper] = this.getAxesHelper({ length: this.bodyScale.max * 2 });
    this[_body] = this.getBody();
    this.applyDisplayTilt(this[_body]);
    const body = this[_body];
    const { texture } = this.props;
    const name = this.props.info && this.props.info.name;
    this.glint = texture && texture.specular ? applyOceanGlint(body.mesh.material) : null;
    this.lod = new BodyLod({
      name,
      texture,
      mesh: body.mesh,
      makeGeometry: (segments) => body.makeGeometry(segments),
      placeholders: this.glint ? { roughnessMap: NO_OCEAN } : {},
      initial: { tier: OPENING_TIER, set: this.openingSet },
      ...LOD_OPTIONS,
    });
    // Cloud layer (Earth): a child of the body group, so it shares the tilt.
    if (this.openingClouds) {
      this.clouds = new CloudLayer({ name, texture, under: body.mesh, initial: this.openingClouds });
      body.add(this.clouds.mesh);
    }
    // Rings: a child of the body group (tilt, no spin), sized to the body.
    if (this.ringMap) {
      this.rings = new Rings({
        map: this.ringMap,
        spec: this.ringSpec,
        kmToWorld: body.specs.polarRadius / this.props.specs.polar_radius,
        eclipse: createEclipseUniforms(),
      });
      body.add(this.rings.mesh);
      // The rings shade the planet too.
      applyRingShadow(body.mesh.material, this.rings.shadowUniforms);
    }
    console.log(this[_body].toString());

    const light = this.getVernalEquinoxDirectionalLight();
    if (this.rings) this.liftLightAboveRings(light, body);

    scene.add( this[_axesHelper] );
    scene.add( this[_body] );
    scene.add( light );
  }

  // Tip the key light toward the (display) north pole, the side the camera
  // looks from, so the rings' lit face is the one in view.
  liftLightAboveRings(light, body) {
    const pole = new THREE.Vector3(0, 1, 0).applyQuaternion(body.quaternion);
    const e = THREE.MathUtils.degToRad(RING_LIGHT_ELEVATION_DEG);
    const dir = light.position.clone().normalize().multiplyScalar(Math.cos(e)).addScaledVector(pole, Math.sin(e));
    light.position.copy(dir.multiplyScalar(10));
  }

  // The planet's shadow on its rings, from a Sun far along the key light with
  // its real angular size.
  updateRingShadow(camera) {
    const far = this[_body].radius * 1e4;
    const sunAngle = SUN_RADIUS_KM / ((this.sunAu || DEFAULT_SUN_AU) * AU_KM);
    camera.updateMatrixWorld();
    this.rings.updateShadow({
      sunPos: this.keyLight.position.clone().normalize().multiplyScalar(far),
      sunRadius: far * sunAngle,
      planet: { pos: new THREE.Vector3(), radius: this[_body].radius },
      camera,
    });
    this.rings.updatePlanetShadow(camera);
  }

  render() {
    return this.state.loading
      ? <p>Loading...</p>
      : (
          <ThreeModel
            cameraParams={{}}
            cameraConfigurator={this.configureCamera}
            rendererParams={{}}
            controlsParams={{}}
            guiParams={{}}
            guiConfigurator={this.configureGUI}
            preRender={this.preRender}
            renderScene={this.renderScene}
          />
        );
  }

  renderScene = (three) => {
    const { scene, camera, controls, renderer } = three;
    const clock = new THREE.Clock();
    exposeForTests({ view: 'body', model: this, ...three });
    // Spin angle (rad). On the model so the review suite can pin it.
    this.spinRad = 0;
    const spinRadPerSec = (2 * Math.PI) / BODY_SPIN_SECONDS_PER_REV;

    const bodyCentre = new THREE.Vector3();

    const render = () => {
      if (this.unmounted) return; // stop drawing once the view is gone
      const delta = clock.getDelta();
      lodMonitor.frame(delta, renderer);

      if (this.guiSettings.animate) {
        // Uniform baseline spin for every body, scaled by the global time
        // multiplier. Accumulated incrementally so a mid-spin scale change
        // doesn't jump.
        this.spinRad += delta * spinRadPerSec * simSettings.timeScale;
      }
      this[_body].updatePosition(this.spinRad);

      // Brightness mode/compression apply live.
      if (this.keyLight) {
        this.keyLight.intensity = BODY_SUN_INTENSITY * falloffFactor(this.sunAu, this.sunlight);
      }

      controls.update();
      const px = projectedRadiusPx(this[_body].radius, bodyCentre, camera, renderer.domElement.height);
      this.lod.update(px);
      this[_body].mesh.material.normalScale.setScalar(getPref('relief_strength'));
      if (this.glint) updateOceanGlint(this.glint);
      if (this.clouds) {
        // The showcase spin is one "day" per revolution; the clouds drift
        // east by their daily amount on top of it.
        this.clouds.update(px);
        this.clouds.mesh.rotation.y = this.spinRad + CloudLayer.driftRad(this.spinRad / (2 * Math.PI));
      }
      if (this.rings) this.updateRingShadow(camera);

      // Render the scene/camera combination
      renderer.render(scene, camera);

      // Repeat
      requestAnimationFrame(render);
    };

    requestAnimationFrame(render);
  }
};
