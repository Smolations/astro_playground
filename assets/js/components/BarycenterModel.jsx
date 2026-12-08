import React from 'react';
import * as THREE from 'three';

import ThreeModel from './ThreeModel';
import Orbit from '../three/models/orbit';
import OrbitStream, { SAMPLES, osculatingPeriod, utcPlus } from '../three/lib/orbit-stream';
import Locator from '../three/lib/marker';
import { get as getPref } from '../lib/preferences';
import { AU_KM, createSunlightSettings, falloffFactor, formatIrradiance, addSunlightControls } from '../three/lib/sunlight';
import simSettings, { setBaseEtPerWallSecond } from '../three/lib/sim-settings';
import { exposeForTests } from '../three/lib/test-hook';
import { BodyLod, loadTierSet, lodMonitor, projectedRadiusPx } from '../three/lib/lod';
import applyBodyLighting, { NO_LIGHTS } from '../three/lib/body-lighting';
import { applyOceanGlint, updateOceanGlint, NO_OCEAN } from '../three/lib/ocean-glint';
import CloudLayer, { hasClouds, loadCloudTier } from '../three/lib/cloud-layer';
import Rings, { applyRingShadow, loadRingTexture, ringsFor } from '../three/lib/rings';
import CentralSun, { sunMaterial } from '../three/lib/central-sun';
import { fitNearPlane, minSizeScale } from '../three/lib/min-size';
import {
  SUN_RADIUS_KM, applyEclipses, createEclipseUniforms, pickOccluders, sunVisibility, updateEclipseUniforms,
} from '../three/lib/eclipses';

const DEFAULT_START_UTC = '2026-01-01T00:00:00';
// NAIF id for the Sun — fetched as an extra trajectory to drive real lighting.
const SUN_SPICE_ID = '10';
// Each body streams windows sized to its own period (three/lib/orbit-stream.js).
// A moon's is about 40 days over SAMPLES points (~0.04 day a step, fine enough
// for Metis and Amalthea at ~0.3-0.5 day); a planet's spans its year.

// True proportions: the largest orbit maps to this many scene units.
const TARGET_SCENE_RADIUS = 8;

// Fallback framing for a system with no orbital extent (a moonless planet on
// its own barycenter): scale so the largest body radius spans 1/this of the
// scene, rather than dividing by a ~0 orbit radius.
const MIN_EXTENT_BODY_RADII = 3;

// Frame the system on its *regular* extent: ignore orbits beyond this multiple
// of the median orbit radius when choosing the initial scale. A distant
// irregular moon (Saturn's Phoebe ~215 planet radii out, Neptune's Nereid)
// would otherwise dominate the scale and load the view absurdly zoomed out.
// Trimmed orbits still render — they just extend past the initial frame.
const FRAME_MEDIAN_MULTIPLE = 12;

// GLOBAL simulation speed: ephemeris-time seconds advanced per wall-second at
// time scale 1 — the same for every system, so a body's on-screen speed
// reflects its true period (an inner moon really is faster than an outer one).
// Calibrated to ~one lunar orbit per minute. (An "actual" mode would set this
// to 1, making motion imperceptible.)
const ET_PER_WALL_SECOND = (27.321661 * 86400) / 60;

const DEG2RAD = Math.PI / 180;

// SphereGeometry's poles are on local +Y, so a body's spin axis is local +Y
// before we tilt it. Scene up is +Z (the ecliptic normal), so an untilted mesh
// has its poles pointing sideways — that's the "bodies look tipped" bug (#1).
const LOCAL_POLE = new THREE.Vector3(0, 1, 0);

// Build the rotation carrying the mesh's body-fixed axes onto the body's real
// ones. SphereGeometry + an equirectangular map put longitude 0 (map centre) on
// local +X, north on local +Y, and 90°E on local -Z, so local +Z is
// prime × pole. Matching all three fixes the rotational phase as well as the
// tilt, so the right face points at the Sun at the epoch: Earth's day side,
// and the Moon's near side toward Earth.
function bodyFixedQuat(pole, prime) {
  const p = pole.clone().normalize();
  // Re-orthogonalize the meridian against the pole (cheap insurance).
  const x = prime.clone().addScaledVector(p, -prime.dot(p)).normalize();
  const z = new THREE.Vector3().crossVectors(x, p);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, p, z));
}

// Scratch quaternion reused each frame to avoid per-frame allocation.
const _spinQ = new THREE.Quaternion();

// Zoom-in cap for a focused body: closest approach leaves a full body-diameter
// of empty space between the camera and the surface, so distance-to-centre =
// radius + diameter = 3× radius. Sizing the cap to the body keeps a tiny moon
// (Earth's Moon in the system view, Earth among the planets) reachable; the
// near plane follows the camera in (min-size.js), so nothing clips.

// Zoom-in cap when following the barycenter itself (no single focused body).
const BARY_MIN_DISTANCE = 0.15;

// Default whole-system framing offset (camera relative to the look-at target):
// a 3/4 view ~40° above the ecliptic. Used at load and to reset framing when the
// Follow target changes, so switching Follow doesn't inherit a deep Focus zoom.
const DEFAULT_VIEW_OFFSET = new THREE.Vector3(0, -TARGET_SCENE_RADIUS * 1.3, TARGET_SCENE_RADIUS * 1.05);

// Focus dolly: frame the body at this many radii from centre (~⅓ of view
// height at fov 70) and ease the move over this many seconds.
const FRAME_RADII = 4.5;
const FOCUS_SECONDS = 0.8;

// Ambient fill in the system view. Low, so the real directional Sun leaves a
// visible terminator/phase instead of washing the dark side flat.
const AMBIENT_INTENSITY = 0.2;

// Sunlight intensity at 1 AU (Earth's distance). Other systems scale from it
// by the view's brightness mode (three/lib/sunlight.js).
const SUN_INTENSITY = 1.3;
// Distance to park the directional Sun light — only its direction matters.
const SUN_LIGHT_DIST = 50;

// Reflected light between a close pair (#28 item 5): moonlight on Earth's night
// side and earthshine on the Moon's. Each acts as a second, weak sun from the
// source body's true position, scaled by how much of the source's day side
// faces the target (lambertPhase): moonlight is strongest at full moon and
// gone at new moon, and earthshine is the reverse. Real moonlight is about
// 1e-6 of sunlight and invisible beside it, so the gains are stylised. That is
// also why the light is gated to the target's night side: in daylight the
// exaggeration would show; at night it reads as moonlight. Earth is far
// brighter seen from the Moon (13× the area, higher albedo) than the Moon is
// from Earth, hence the larger earthshine gain. Keyed by NAIF id. The gains
// are user settings (#30), read each frame from the preference named by
// `gainKey`; the defaults live in priv/preferences.defaults.json.
const REFLECTED_LIGHT = [
  { target: 399, source: 301, gainKey: 'moonlight_gain', color: 0xd6dcff }, // moonlight on Earth
  { target: 301, source: 399, gainKey: 'earthshine_gain', color: 0xc4d4ff }, // earthshine on the Moon (Earth's blue)
];

// Light reflected by a diffuse (Lambert) sphere toward an observer at phase
// angle `alpha` (rad; the angle at the reflector between the Sun and the
// observer), relative to full phase. 1 when the observer sees it full, 0 when
// new. It falls faster than the illuminated fraction (1 + cos α) / 2: a quarter
// moon sends about 1/3 of full moon's light, not half.
function lambertPhase(alpha) {
  return (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI;
}

// Level of detail (three/lib/lod.js): the near tier's detail maps, as material
// slot -> texture-record field, and which of them hold sRGB data. The ocean
// mask rides in the roughness slot (three/lib/ocean-glint.js).
const LOD_DETAIL = { emissiveMap: 'emissive', normalMap: 'normal', roughnessMap: 'specular' };
const LOD_OPTIONS = { detail: LOD_DETAIL, srgb: ['emissiveMap'] };

// Scratch quaternion for a cloud layer's drift.
const _driftQ = new THREE.Quaternion();

// Scratch vectors for the per-frame view-space light directions.
const _sunView = new THREE.Vector3();
const _reflView = new THREE.Vector3();

const smoothstep = (t) => t * t * (3 - 2 * t);

// Treat a non-2xx response (e.g. a 500 HTML error page) as a failure rather
// than trying to JSON.parse "<!DOCTYPE ...".
function okJson(r) {
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}


export default class BarycenterModel extends React.Component {
  constructor(props) {
    super(props);
    this.state = { loading: true, error: null };

    this.orbits = [];        // [{ orbit: Orbit, mesh, locator, body }]
    this.scale = 1;          // km -> scene units
    this.et = 0;             // continuous ephemeris clock
    // timeScale is global (top-center TimeScaleControl) — not a per-view knob.
    this.guiSettings = {
      animate: true, follow: 'Barycenter', markers: false, guide: false,
    };
    this.sunlight = createSunlightSettings('system');
    this._lastGuide = false;
    this._lastMarkers = false;
    this._followName = 'Barycenter';
    this._prevFollowPos = new THREE.Vector3();

    this.startUtc = DEFAULT_START_UTC;
    this.sunOrbit = null;        // interpolated Sun path driving the key light
    this.sunDirWorld = new THREE.Vector3(0, 0, 1); // unit direction to the Sun (world)
    this.litBodies = [];         // orbit entries with patched lighting (entry.lighting uniforms)
    this.sunFactor = 1;          // the brightness mode's falloff factor, shared by reflected light
    this._focus = null;          // active dolly transition, or null
    this._focusRequested = false;
  }

  componentWillUnmount() {
    this.unmounted = true;
    (this.orbits || []).forEach((e) => {
      if (e.lod) e.lod.dispose();
      if (e.clouds) e.clouds.dispose();
      if (e.rings) e.rings.dispose();
    });
    if (this.centralSun) this.centralSun.dispose();
  }

  // True when every body (and cloud layer) shows the level of detail its size
  // calls for.
  lodSettled() {
    return (this.orbits || []).every((e) => e.lod.settled && (!e.clouds || e.clouds.lod.settled));
  }

  async componentDidMount() {
    // Register this view's 1× rate so the global control's hint reflects
    // orbital time flow while a system is on screen.
    setBaseEtPerWallSecond(ET_PER_WALL_SECOND);
    try {
      const barycenter = this.props.model;
      this.observer = String(barycenter.spice_id);
      const orbiting = (this.props.orbiting || []).map((o) => o.orbiting);

      const start = this.startUtc;

      // Load each body independently and skip any whose trajectory or size
      // fails (tiny moons with no measured radii, or bodies with no loaded
      // ephemeris kernel) — one missing body shouldn't blank the whole system.
      // A two-sample probe at the start checks the ephemeris and gives the
      // state that sizes the body's window.
      const loaded = await Promise.all(
        orbiting.map(async (body) => {
          try {
            const probe = await this.fetchTrajectory(body, start, utcPlus(start, 60), 2);
            if (!probe || !probe.samples || !probe.samples.length) return null;

            const specs = await fetch(`/api/objects/${body.id}/size_and_shape`).then(okJson);
            // Open on the far tier (a 64 px thumbnail); level of detail loads
            // more as a body grows on screen.
            const farSet = await loadTierSet('far', body.texture, LOD_OPTIONS);
            const cloudsFar = hasClouds(body.texture) ? await loadCloudTier('far', body.texture) : null;
            // Rings (Saturn): a small radial profile, loaded once.
            const ringMap = ringsFor(body.spice_id, body.texture)
              ? await loadRingTexture(body.texture).catch(() => null)
              : null;

            // Real axial tilt + rotation sense/rate from SPICE (in ECLIPJ2000,
            // the scene frame). Best-effort: a body without orientation falls
            // back to pole-up / no spin rather than being skipped.
            const orientation = await fetch(`/api/objects/${body.id}/orientation`)
              .then(okJson)
              .catch(() => null);

            return { body, state: probe.samples[0], specs, farSet, cloudsFar, ringMap, orientation };
          } catch (e) {
            console.warn(`Skipping ${body.name} in system view:`, String(e));
            return null;
          }
        })
      );

      let data = loaded.filter(Boolean);
      if (!data.length) throw new Error('no renderable bodies in this system');
      this.et = data[0].state.et;
      // Window start (reset on a "Now" jump). Spin is phased off each body's
      // absolute orientation epoch instead; this is only the fallback reference
      // for a body whose orientation lacks a prime meridian.
      this.et0 = this.et;

      // Size each body's window by its period about the system's dominant
      // mass, then load them all: a period of history and one ahead.
      const dominant = data.reduce((a, d) => ((d.specs.mu || 0) > (a.specs.mu || 0) ? d : a), data[0]);
      const mu = dominant.specs.mu || 0;
      const rate = this.rateEt();
      data = (
        await Promise.all(
          data.map(async (d) => {
            const stream = new OrbitStream({
              fetchSamples: (a, b) => this.fetchSamples(d.body, a, b),
              periodEt: d === dominant ? null : osculatingPeriod(d.state, mu),
            });
            try {
              const samples = await stream.load(start, rate);
              return { ...d, stream, traj: { samples } };
            } catch (e) {
              console.warn(`Skipping ${d.body.name} in system view:`, String(e));
              return null;
            }
          })
        )
      ).filter(Boolean);
      if (!data.length) throw new Error('no renderable bodies in this system');
      this.data = data;
      this.bodyList = this.data.map((d) => d.body);

      // True-proportion scale, framed on the system's regular extent. Take each
      // body's max distance from the barycenter over the window, then frame on
      // the largest that's within FRAME_MEDIAN_MULTIPLE of the median — so a
      // distant irregular moon (Phoebe, Nereid) doesn't blow out the scale and
      // leave the main system a speck. Trimmed orbits still render past the frame.
      const bodyRadii = this.data
        .map((d) => Math.max(...d.traj.samples.map((s) => Math.hypot(s.x, s.y, s.z))))
        .sort((a, b) => a - b);

      const median = bodyRadii[Math.floor(bodyRadii.length / 2)];
      const cap = median * FRAME_MEDIAN_MULTIPLE;
      const framed = bodyRadii.filter((r) => r <= cap);
      const frameR = framed.length ? framed[framed.length - 1] : bodyRadii[bodyRadii.length - 1];

      // A moonless planet sits essentially on its own barycenter, so frameR ~ 0 —
      // dividing by it yields an infinite scale and a NaN-sized (invisible)
      // sphere. Floor the extent by the largest body radius so it stays visible.
      const maxBodyR = Math.max(
        ...this.data.map((d) => d.specs.polar_radius || d.specs.equatorial_radius_large || 1000)
      );
      const extentKm = Math.max(frameR, maxBodyR * MIN_EXTENT_BODY_RADII);
      this.scale = TARGET_SCENE_RADIUS / extentKm;

      // How the Sun lights the view. Among the planets (observer '0') it is
      // one of the bodies, lighting each from its own direction ('central',
      // three/lib/central-sun.js). Seen from a planet's barycenter it is far
      // off: an extra interpolated trajectory aims one directional light
      // ('distant'). It isn't bound to the planet, so it streams like a
      // dominant body: no history, the minimum window. With neither (the Sun
      // failed to load), a fixed key light.
      const sunBody = this.data.some((d) => String(d.body.spice_id) === SUN_SPICE_ID);
      if (this.observer === '0') {
        this.sunMode = sunBody ? 'central' : null;
      } else {
        const sunStream = new OrbitStream({
          fetchSamples: (a, b) => this.fetchSamples({ spice_id: SUN_SPICE_ID }, a, b),
        });
        this.sunSamples = await sunStream.load(start, rate).catch(() => null);
        if (this.sunSamples) this.sunStream = sunStream;
        this.sunMode = this.sunSamples ? 'distant' : null;
      }

      this.setState({ loading: false });
    } catch (err) {
      console.error('BarycenterModel load failed', err);
      this.setState({ loading: false, error: String(err) });
    }
  }

  // Ephemeris seconds the clock advances per wall second right now.
  rateEt() {
    return simSettings.timeScale * ET_PER_WALL_SECOND;
  }

  // One contiguous window (close=false) for a single body.
  fetchTrajectory = (body, startUtc, stopUtc, steps = SAMPLES, clamp = false) =>
    fetch('/api/trajectory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        observer: this.observer,
        target: String(body.spice_id),
        start: startUtc,
        stop: stopUtc,
        steps,
        frame: 'ECLIPJ2000',
        close: false,
        clamp,
      }),
    }).then(okJson);

  // A streaming window's samples, trimmed to the kernels' coverage (a
  // period of history can reach past a kernel's start).
  fetchSamples = (body, startUtc, stopUtc) =>
    this.fetchTrajectory(body, startUtc, stopUtc, SAMPLES, true).then((t) => t.samples);

  // Every stream: each body's, and the Sun's when it lights the view.
  streams() {
    return [...this.orbits.map((e) => e.stream), this.sunStream].filter(Boolean);
  }

  // Reset the whole view to a new start epoch (the "Now" button). Meshes/orbits
  // already exist, so this is just a buffer swap + clock reset via the streaming
  // path — bodies jump to that date's real positions and the lighting follows.
  jumpTo = async (startUtc) => {
    if (this._jumping || !this.orbits.length) return;
    this._jumping = true;
    try {
      const rate = this.rateEt();
      const [{ et }] = await Promise.all([
        fetch('/api/get_state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date: startUtc }),
        }).then(okJson),
        ...this.streams().map((st) => st.load(startUtc, rate).catch((e) => console.warn('jumpTo window failed', String(e)))),
      ]);
      this.startUtc = startUtc;
      // Reset the clock (and spin phase reference) to the new start.
      this.et = this.et0 = et;
      // Leave `_followName`/`_prevFollowPos` alone: next frame applyFollow's
      // track branch translates the camera by the teleport delta (new − stale
      // followPos), so the followed body stays framed at the same zoom through
      // the jump — and it deliberately does NOT reset framing the way a Follow
      // *switch* does.
    } catch (e) {
      console.warn('jumpTo failed', String(e));
    } finally {
      this._jumping = false;
    }
  };

  // Current UTC trimmed to the API's second-resolution format.
  nowUtc() {
    return new Date().toISOString().replace(/\.\d+Z$/, '');
  }

  configureGUI = (gui) => {
    gui.add(this.guiSettings, 'animate').name('Animate?');
    gui.add(this.guiSettings, 'follow', ['Barycenter', ...this.bodyList.map((b) => b.name)]).name('Follow');
    // Dolly in to frame the followed body at a lit 3/4 angle (no-op for Barycenter).
    gui.add({ focus: () => { this._focusRequested = true; } }, 'focus').name('Focus body');
    // Jump the whole system to today's real positions + lighting.
    gui.add({ now: () => this.jumpTo(this.nowUtc()) }, 'now').name('Now');
    gui.add(this.guiSettings, 'markers').name('Show markers');
    gui.add(this.guiSettings, 'guide').name('Show ellipse guide');
    // Brightness mode + compression, applied live in the render loop. Only
    // when the real Sun is lit (not the Solar-System view's fixed key light).
    if (this.sunMode) addSunlightControls(gui, this.sunlight);
    gui.open();
    return gui;
  };

  configureCamera = (camera) => {
    // A 3/4 top-down view (~40° above the orbital plane): orbits open into
    // legible ellipses and the system fills the frame, while enough obliquity
    // remains to read inclinations. A near-edge-on default made every system
    // look like a flat smear.
    //
    // Up is the ecliptic normal (+Z), as in SpheroidModel. OrbitControls orbits
    // about camera.up, so with three's default +Y up, horizontal drags spun the
    // view about an in-plane axis (nearly the Sun line at some epochs) instead
    // of sweeping around the system. Must be set before the controls are built
    // (ThreeModel calls this configurator first).
    camera.up.set(0, 0, 1);
    camera.position.copy(DEFAULT_VIEW_OFFSET);
    camera.lookAt(new THREE.Vector3(0, 0, 0));
    return camera;
  };

  preRender = ({ scene }) => {
    this.ambientLight = new THREE.AmbientLight(0xffffff, AMBIENT_INTENSITY);
    scene.add(this.ambientLight);

    if (this.sunMode === 'distant') {
      // Real Sun: a directional light aimed from the Sun's true position (updated
      // each frame from an interpolated Sun path), so bodies show real phases.
      this.sunOrbit = new Orbit({ scale: this.scale });
      this.sunStream.attach(this.sunOrbit);
      this.sunLight = new THREE.DirectionalLight(0xffffff, SUN_INTENSITY);
      scene.add(this.sunLight);
    } else if (!this.sunMode) {
      // Fallback (no Sun loaded): the old fixed key light.
      const key = new THREE.DirectionalLight(0xffffff, 1.2);
      key.position.set(-10, -6, 4);
      scene.add(key);
      this.sunDirWorld.copy(key.position).normalize();
    }

    // Barycenter locator: a constant-size gold dot. No physical size, so it
    // never fades. Hidden unless markers are enabled.
    this.baryLocator = new Locator({ color: 0xffcc33, size: 9, worldRadius: 0 });
    this.baryLocator.update(new THREE.Vector3(0, 0, 0));
    this.baryLocator.object3d.visible = this.guiSettings.markers;
    scene.add(this.baryLocator.object3d);
    scene.add(new THREE.AxesHelper(TARGET_SCENE_RADIUS * 0.5));

    this.orbits = this.data.map(({ body, specs, farSet, cloudsFar, ringMap, stream, orientation }) => {
      const orbit = new Orbit({ scale: this.scale });
      stream.attach(orbit);
      orbit.object3ds.forEach((o) => scene.add(o));

      const radiusKm = specs.polar_radius || specs.equatorial_radius_large || 1000;
      const worldRadius = radiusKm * this.scale;

      // The Sun at the centre is the light, not lit by it.
      const isSun = this.sunMode === 'central' && String(body.spice_id) === SUN_SPICE_ID;
      const material = isSun
        ? sunMaterial()
        : new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 1,
            metalness: 0.05,
          });
      const lit = !isSun;
      const reflected = (lit && REFLECTED_LIGHT.find((r) => r.target === Number(body.spice_id))) || null;
      const nightLights = lit && !!(body.texture && body.texture.emissive);
      const lighting =
        nightLights || reflected ? applyBodyLighting(material, { nightLights, reflected: !!reflected }) : null;
      const glint = lit && body.texture && body.texture.specular ? applyOceanGlint(material) : null;
      // Eclipses need the real Sun (not the fixed key light).
      const eclipse = lit && this.sunMode ? createEclipseUniforms() : null;
      if (eclipse) applyEclipses(material, eclipse);

      // Maps and sphere detail follow the body's size on screen.
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
      const lod = new BodyLod({
        name: body.name,
        texture: body.texture,
        mesh,
        makeGeometry: (segments) => new THREE.SphereGeometry(worldRadius, segments, segments),
        placeholders: { ...(nightLights && { emissiveMap: NO_LIGHTS }), ...(glint && { roughnessMap: NO_OCEAN }) },
        initial: { tier: 'far', set: farSet },
        ...LOD_OPTIONS,
      });

      // Cloud layer (Earth), lit with the body's own day/night uniforms.
      const clouds = cloudsFar
        ? new CloudLayer({
            name: body.name,
            texture: body.texture,
            under: mesh,
            initial: cloudsFar,
            lighting: lighting ? { reflected: !!reflected, uniforms: lighting } : null,
            eclipse,
          })
        : null;

      // Orient the body to its real IAU frame, expressed in ECLIPJ2000 (the
      // scene frame), at the orientation epoch: pole for the tilt, prime meridian
      // for the rotational phase. Pole only (older response) → tilt with an
      // arbitrary phase. Missing orientation → pole up (ecliptic north).
      const pole =
        orientation && orientation.pole
          ? new THREE.Vector3(orientation.pole.x, orientation.pole.y, orientation.pole.z)
          : new THREE.Vector3(0, 0, 1);
      const prime = orientation && orientation.prime_meridian;
      const phased = prime && Number.isFinite(orientation.et);
      const tiltQuat = phased
        ? bodyFixedQuat(pole, new THREE.Vector3(prime.x, prime.y, prime.z))
        : new THREE.Quaternion().setFromUnitVectors(LOCAL_POLE, pole.normalize());
      mesh.quaternion.copy(tiltQuat);

      // deg/day; sign encodes prograde(+)/retrograde(-). No orientation → no spin.
      const spinRate =
        orientation && Number.isFinite(orientation.rotation_deg_per_day)
          ? orientation.rotation_deg_per_day
          : 0;
      // Spin is measured from the orientation epoch (absolute), not the window
      // start, so time of day stays real across window swaps and "Now" jumps.
      // null → fall back to the window start (this.et0).
      const spinEt0 = phased ? orientation.et : null;

      // Rings, in the equatorial plane; the planet's shadow falls on them.
      const rings = ringMap
        ? new Rings({
            map: ringMap,
            spec: ringsFor(body.spice_id, body.texture),
            kmToWorld: this.scale,
            eclipse: this.sunMode ? createEclipseUniforms() : null,
          })
        : null;
      if (rings) rings.mesh.quaternion.copy(tiltQuat);
      // ...and they shade the planet (needs the real Sun).
      if (rings && this.sunMode) applyRingShadow(material, rings.shadowUniforms);

      scene.add(mesh);
      if (clouds) scene.add(clouds.mesh);
      if (rings) scene.add(rings.mesh);

      // Findability: a constant-pixel dot that fades as the real sphere resolves.
      const locator = new Locator({ worldRadius });
      locator.object3d.visible = this.guiSettings.markers;
      scene.add(locator.object3d);

      // What the Solar System view's per-body falloff scales (central-sun.js),
      // each from its colour at falloff 1.
      const parts = [mesh.material, clouds && clouds.mesh.material, rings && rings.material]
        .filter(Boolean)
        .map((m) => ({ material: m, base: m.color.r }));

      return {
        orbit, stream, mesh, lod, clouds, rings, glint, eclipse, locator, body, tiltQuat, spinRate, spinEt0, worldRadius, lighting, reflected,
        naifId: Number(body.spice_id),
        isSun,
        parts,
        occluders: [],
      };
    });

    // Among the planets the Sun is a body: a point light at its position.
    if (this.sunMode === 'central') {
      const sunEntry = this.orbits.find((e) => e.isSun);
      this.sunOrbit = sunEntry.orbit;
      this.centralSun = new CentralSun({ scene, intensity: SUN_INTENSITY, sunEntry });
      this.sunLight = this.centralSun.light;
    }

    // Reflected light needs its source in the scene (the Earth–Moon system, not
    // the Solar System overview) and the real Sun to light the source.
    this.orbits.forEach((e) => {
      if (e.reflected) {
        e.reflectedFrom = this.sunOrbit
          ? this.orbits.find((o) => Number(o.body.spice_id) === e.reflected.source) || null
          : null;
        if (!e.reflectedFrom) e.reflected = null;
      }
    });
    this.litBodies = this.orbits.filter((e) => e.lighting);
  };

  // Cap zoom-in relative to the focused body's size: you can approach until the
  // camera is one body-diameter off the surface, then it stops. Keeps small
  // bodies reachable while never letting the camera punch into a large one.
  updateMinDistance(controls) {
    if (this.guiSettings.follow === 'Barycenter') {
      controls.minDistance = BARY_MIN_DISTANCE;
      return;
    }
    const entry = this.orbits.find((o) => o.body && o.body.name === this.guiSettings.follow);
    const r = entry ? entry.worldRadius : 0;
    controls.minDistance = r > 0 ? 3 * r : BARY_MIN_DISTANCE;
  }

  // Each body streams its own next window as the clock nears its end
  // (three/lib/orbit-stream.js). The clock is held to the shortest buffer, so
  // a slow fetch pauses motion briefly rather than teleporting.
  maybeStream() {
    if (this._jumping) return;
    const streams = this.streams();
    if (!streams.length) return;
    const rate = this.rateEt();
    streams.forEach((st) => st.update(this.et, rate));
    this.et = Math.min(this.et, ...streams.map((st) => st.endEt));
  }

  getFollowPos() {
    if (this.guiSettings.follow === 'Barycenter') return new THREE.Vector3(0, 0, 0);
    const entry = this.orbits.find((o) => o.body && o.body.name === this.guiSettings.follow);
    return entry ? entry.orbit.positionAtEt(this.et) : new THREE.Vector3(0, 0, 0);
  }

  // Keep the followed body centred: on switch, re-anchor to it while preserving
  // the current view offset; otherwise translate camera + target by how far it
  // moved this frame.
  applyFollow(camera, controls) {
    const followPos = this.getFollowPos();

    if (this.guiSettings.follow !== this._followName) {
      // Reset to the default whole-system framing, then centre on the new
      // target — don't inherit the current (possibly deep Focus) zoom, or
      // switching Follow could bury the camera inside a large body.
      controls.target.copy(followPos);
      camera.position.copy(followPos).add(DEFAULT_VIEW_OFFSET);
      this._followName = this.guiSettings.follow;
      this.updateMinDistance(controls);
    } else {
      const d = followPos.clone().sub(this._prevFollowPos);
      camera.position.add(d);
      controls.target.add(d);
    }

    this._prevFollowPos.copy(followPos);
  }

  // Scale the Sun and ambient light for the system's distance from the Sun.
  // Ambient scales too, so the lit:dark contrast stays the same as at Earth
  // rather than flattening as the Sun light dims.
  applySunFalloff(au) {
    const f = falloffFactor(au, this.sunlight);
    this.sunFactor = f;
    this.sunLight.intensity = SUN_INTENSITY * f;
    this.ambientLight.intensity = AMBIENT_INTENSITY * f;
    const text = formatIrradiance(au);
    if (text !== this.sunlight.readout) this.sunlight.readout = text;
  }

  // Moonlight / earthshine on `e` from `e.reflectedFrom`, for this frame:
  // direction = toward the source; strength = gain × phase × the brightness
  // mode's falloff (the source is lit by the same, distance-scaled Sun).
  updateReflectedLight(e, camera) {
    const src = e.reflectedFrom;
    const srcPos = src.mesh.position;
    const toSun = this.sunOrbit.positionAtEt(this.et).sub(srcPos);
    const toTarget = e.mesh.position.clone().sub(srcPos);
    const phase = lambertPhase(toSun.angleTo(toTarget));
    e.reflectedPhase = phase;
    e.reflectedGain = getPref(e.reflected.gainKey);
    e.lighting.uReflColor.value.set(e.reflected.color).multiplyScalar(e.reflectedGain * phase * this.sunFactor);
    _reflView.copy(toTarget).negate().normalize().transformDirection(camera.matrixWorldInverse);
    e.lighting.uReflDirView.value.copy(_reflView);
  }

  // Eclipses: for each body, the bodies whose shadow can reach it this frame
  // (usually none), handed to its shader in view space. Radii and positions
  // are the true ones (the scene is true scale; see eclipses.js).
  updateEclipses(camera) {
    camera.updateMatrixWorld();
    const sunPos = this.sunOrbit.positionAtEt(this.et);
    const sunRadius = SUN_RADIUS_KM * this.scale;
    // The Sun, when it's one of the bodies, neither casts nor receives.
    const bodies = this.orbits
      .filter((e) => !e.isSun)
      .map((e) => ({ entry: e, pos: e.mesh.position, radius: e.worldRadius, naifId: e.naifId }));
    bodies.forEach(({ entry: e }) => {
      const others = bodies.filter((b) => b.entry !== e);
      e.occluders = pickOccluders(e.mesh.position, e.worldRadius, others, sunPos, sunRadius);
      updateEclipseUniforms(e.eclipse, { sunPos, sunRadius, occluders: e.occluders, camera });
      // The planet shadows its own rings.
      if (e.rings) {
        e.rings.updateShadow({ sunPos, sunRadius, planet: bodies.find((b) => b.entry === e), camera });
        // ...and the rings shade the planet.
        e.rings.updatePlanetShadow(camera);
      }
    });
  }

  // Fraction of the Sun visible from a world point on body `e`, with the
  // occluders picked this frame (the CPU mirror of the shader; for tests).
  sunVisibilityAt(e, worldPoint) {
    const sunPos = this.sunOrbit.positionAtEt(this.et);
    return sunVisibility(worldPoint, sunPos, SUN_RADIUS_KM * this.scale, e.occluders);
  }

  // Begin a dolly that frames the followed body. No-op when following the
  // barycenter (nothing specific to frame).
  beginFocus(camera, controls) {
    const name = this.guiSettings.follow;
    if (name === 'Barycenter') return;
    const entry = this.orbits.find((o) => o.body && o.body.name === name);
    if (!entry) return;

    const d = FRAME_RADII * entry.worldRadius;

    // Dolly straight in along the CURRENT sightline: keep the user's orientation
    // (don't reorient the orbital plane — a sun-relative angle could swing the
    // system edge-on/vertical, which is disorienting, especially for a tilted
    // moon plane like Saturn's). Real Sun lighting still gives the phase; the
    // user can orbit for a different angle. Fall back to the default 3/4
    // direction only if the camera sits right on the target.
    const dir = camera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 1e-9) dir.set(0, -1.3, 1.05);
    dir.normalize();

    this._focus = {
      t: 0,
      name,
      entry,
      from: camera.position.clone(),
      fromTarget: controls.target.clone(),
      destOffset: dir.multiplyScalar(d),
    };
    this.guiSettings.follow = name; // so applyFollow tracks it after the dolly
    this.updateMinDistance(controls);
  }

  // Advance the active dolly; hand control back to applyFollow when it lands.
  stepFocus(camera, controls, delta) {
    const f = this._focus;
    f.t = Math.min(1, f.t + delta / FOCUS_SECONDS);
    const e = smoothstep(f.t);

    const bodyPos = f.entry.orbit.positionAtEt(this.et);
    const destPos = bodyPos.clone().add(f.destOffset);
    camera.position.lerpVectors(f.from, destPos, e);
    controls.target.lerpVectors(f.fromTarget, bodyPos, e);

    if (f.t >= 1) {
      this._followName = f.name;
      this._prevFollowPos.copy(bodyPos);
      this._focus = null;
    }
  }

  renderScene = (three) => {
    const { scene, camera, controls, renderer } = three;
    const clock = new THREE.Clock();
    exposeForTests({ view: 'system', model: this, ...three });

    // Initial cap for the default follow (Barycenter); refreshed on each switch.
    this.updateMinDistance(controls);

    const render = () => {
      if (this.unmounted) return; // stop drawing once the view is gone
      const delta = clock.getDelta();
      lodMonitor.frame(delta, renderer);
      if (this.guiSettings.animate) {
        this.et += delta * simSettings.timeScale * ET_PER_WALL_SECOND;
      }

      this.maybeStream();

      if (this.guiSettings.guide !== this._lastGuide) {
        this.orbits.forEach(({ orbit }) => {
          orbit.guideVisible = this.guiSettings.guide;
        });
        this._lastGuide = this.guiSettings.guide;
      }

      if (this.guiSettings.markers !== this._lastMarkers) {
        this.baryLocator.object3d.visible = this.guiSettings.markers;
        this.orbits.forEach(({ locator }) => {
          locator.object3d.visible = this.guiSettings.markers;
        });
        this._lastMarkers = this.guiSettings.markers;
      }

      const viewportHeight = renderer.domElement.height;
      // Place every body for this instant first, then move the camera, then
      // size them: a focused Phobos moves ~1,400 km a frame at 1x with the
      // camera ~50 km out, so sizing against last frame's camera saw a speck.
      this.orbits.forEach((entry) => {
        const { orbit, mesh, clouds, rings, tiltQuat, spinRate, spinEt0 } = entry;
        const pos = orbit.positionAtEt(this.et);
        mesh.position.copy(pos);
        orbit.updateTrail(this.et);

        // Spin about the true pole at the real rate, phased off the same
        // ephemeris clock as the orbit. Compose tilt ∘ spin: spin is about the
        // untilted local pole (+Y), then tilt carries it to the real pole — so
        // the net rotation is about the true axis. Because the spin shares the
        // orbit's clock, a synchronous rotator (Moon, Io, Titan) keeps one face
        // toward its primary instead of tumbling. tiltQuat already holds the
        // real phase at spinEt0, so the face it keeps is the right one.
        const ref = spinEt0 ?? this.et0;
        const spinAngle = spinRate * (this.et - ref) / 86400 * DEG2RAD;
        _spinQ.setFromAxisAngle(LOCAL_POLE, spinAngle);
        mesh.quaternion.copy(tiltQuat).multiply(_spinQ);

        // Clouds ride on the body, drifting east about the same pole.
        if (clouds) {
          clouds.mesh.position.copy(pos);
          _driftQ.setFromAxisAngle(LOCAL_POLE, CloudLayer.driftRad((this.et - ref) / 86400));
          clouds.mesh.quaternion.copy(mesh.quaternion).multiply(_driftQ);
        }
        // Rings follow the planet (tilt only; set once at build).
        if (rings) rings.mesh.position.copy(pos);
      });

      if (this._focusRequested) {
        this._focusRequested = false;
        this.beginFocus(camera, controls);
      }
      if (this._focus) this.stepFocus(camera, controls, delta);
      else this.applyFollow(camera, controls);
      controls.update();

      // Size each body against this frame's camera.
      this.orbits.forEach((entry) => {
        const { mesh, lod, clouds, rings, glint, locator, worldRadius } = entry;
        const pos = mesh.position;
        if (this.guiSettings.markers) locator.update(pos, camera, viewportHeight);
        // Drawn at least min_body_px in radius (min-size.js); detail follows
        // the size drawn.
        const truePx = projectedRadiusPx(worldRadius, pos, camera, viewportHeight);
        const inflate = minSizeScale(truePx);
        const px = truePx * inflate;
        mesh.scale.setScalar(inflate);
        if (clouds) clouds.inflate(inflate);
        if (rings) rings.mesh.scale.setScalar(inflate);
        entry.drawnRadius = (rings ? rings.outerWorld : worldRadius) * inflate;
        lod.update(px);
        if (clouds) clouds.update(px);
        // (The Sun's unlit material has no relief.)
        if (mesh.material.normalScale) mesh.material.normalScale.setScalar(getPref('relief_strength'));
        if (glint) updateOceanGlint(glint);
      });
      fitNearPlane(camera, this.orbits.map((e) => ({ pos: e.mesh.position, radius: e.drawnRadius || e.worldRadius })));

      // The Sun at the centre: light at its position, each body's own
      // falloff, the glow. The readout is the followed body's.
      if (this.centralSun) {
        const lit = this.orbits.filter((e) => !e.isSun);
        const sunPos = this.centralSun.update({
          entries: lit, scale: this.scale, settings: this.sunlight, camera, viewportHeight,
        });
        const followed = lit.find((e) => e.body.name === this.guiSettings.follow);
        if (followed) this.sunDirWorld.copy(sunPos).sub(followed.mesh.position).normalize();
        this.sunFactor = followed ? followed.sunFactor : 1;
        const text = followed ? formatIrradiance(followed.sunAu) : 'per body: follow one';
        if (text !== this.sunlight.readout) this.sunlight.readout = text;
      } else if (this.sunOrbit && this.sunLight) {
        // Aim the real Sun light from the Sun's current direction.
        const s = this.sunOrbit.positionAtEt(this.et);
        if (s.lengthSq() > 1e-9) {
          // Heliocentric distance of the system (barycenter→Sun). Moons sit
          // within ~0.01 AU of it, so one value serves the whole view.
          const au = s.length() / this.scale / AU_KM;
          this.sunDirWorld.copy(s).normalize();
          this.sunLight.position.copy(this.sunDirWorld).multiplyScalar(SUN_LIGHT_DIST);
          this.applySunFalloff(au);
        }
      }


      // Day/night blend: hand each night-lit body the Sun direction in view
      // space (the frame its shader's vNormal lives in), from the final camera.
      if (this.litBodies.length) {
        camera.updateMatrixWorld();
        _sunView.copy(this.sunDirWorld).transformDirection(camera.matrixWorldInverse);
        this.litBodies.forEach((e) => {
          // Among the planets each body sees the Sun from its own direction.
          if (this.centralSun) {
            _sunView.copy(this.sunOrbit.positionAtEt(this.et)).sub(e.mesh.position).normalize()
              .transformDirection(camera.matrixWorldInverse);
          }
          e.lighting.uSunDirView.value.copy(_sunView);
          if (e.reflected) this.updateReflectedLight(e, camera);
        });
      }
      if (this.sunOrbit) this.updateEclipses(camera);

      renderer.render(scene, camera);
      requestAnimationFrame(render);
    };

    requestAnimationFrame(render);
  };

  render() {
    if (this.state.loading) return <p>Loading system…</p>;
    if (this.state.error) return <p>Failed to load system: {this.state.error}</p>;

    return (
      <ThreeModel
        cameraParams={{ nearClip: 0.01, farClip: 100000 }}
        cameraConfigurator={this.configureCamera}
        guiParams={{}}
        guiConfigurator={this.configureGUI}
        preRender={this.preRender}
        renderScene={this.renderScene}
      />
    );
  }
}
