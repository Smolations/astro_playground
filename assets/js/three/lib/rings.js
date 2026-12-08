// Planetary rings (Saturn): a flat annulus in the planet's equatorial plane,
// textured from a radial profile (colour plus transparency, inner edge on the
// left of the image).
//
// The profile's radial extent is calibrated against the real ring edges, not
// guessed: in Solar System Scope's 2K ring map the C ring's inner edge, the B
// ring's inner edge, the Cassini Division and the A ring's outer edge fit a
// linear scale to within ~700 km, which puts the image's edges at 71,440 and
// 140,990 km. The same fit places the Encke Gap within 7 px of the dip in the
// image (tools/textures/manifest.py records this).
//
// The ring lies in the mesh's local XZ plane, perpendicular to local +Y (the
// pole, as for SphereGeometry), so a ring mesh oriented like its planet (the
// tilt, no spin: the profile is symmetric) lies in the planet's equator.
//
// Light (applyRingScattering): the face toward the Sun stays bright even with
// the Sun low. The other face glows faintly with sunlight scattered through
// the ring: little where the ring is thin (little to scatter) or dense (little
// gets through), so from the unlit side the B ring darkens and the C ring and
// Cassini Division stand out, as in Cassini's unlit-side images. The planet's shadow falls across the rings
// through the eclipse shader (eclipses.js), with the planet as the occluder.
//
// The rings' shadow on the planet (applyRingShadow, #50): per pixel, the ray
// toward the Sun meets the ring plane at some radius; between the ring's
// edges it passes through the ring at that radius, and the profile's alpha is
// its coverage there. That gives a normal optical depth (scaled by
// RING_SHADOW_TAU_SCALE), and with the Sun at elevation mu0 the slant path
// lets exp(-tau / mu0) through. With the Sun low the B ring's shadow is
// black, the A ring's nearly so, and the C ring and Cassini Division let
// about 40% through: a grey edge and a stripe. The shadow falls on the hemisphere facing away
// from the lit side of the rings (with the Sun south of them, the north).
// Analytic, like the eclipses, so it's exact at any scale; it goes with the
// eclipses setting.

import * as THREE from 'three';

import { get as getPref } from '../../lib/preferences';
import { applyEclipses, updateEclipseUniforms } from './eclipses';
import addShaderPatch, { declareUniforms, dimSunLight } from './shader-patch';

// By NAIF id: the radii (km) of the ring map's inner and outer edges.
export const RINGS = {
  699: { innerKm: 71440, outerKm: 140990 },
};

// The map's colours run dark: its B ring averages 0.19 in linear light,
// against 0.52 for Saturn's globe map, while in real images the B ring is
// about as bright as the disc. This gain brings the B ring up to the globe.
export const RING_BRIGHTNESS_GAIN = 2.7;

// Strength of the unlit face's scattered glow (stylised; 0 = black).
export const RING_TRANSMISSION = 0.6;
// Share of the ambient fill the unlit face keeps.
export const RING_UNLIT_AMBIENT = 0.1;

// The map's alpha is a visual opacity, not an optical depth: read as one
// (tau = -ln(1 - a)) it makes the thin rings about three times too thick.
// A third of it lands near the measured normal optical depths: C ring 0.12
// (real about 0.1), Cassini Division 0.13 (0.1 to 0.15), A ring 0.46 (0.4 to
// 0.6); the B ring comes out at 0.9 against 1 to 5, but its shadow is black
// either way with the Sun this low.
export const RING_SHADOW_TAU_SCALE = 1 / 3;

export const ringsFor = (naifId, texture) =>
  texture && texture.rings && RINGS[Number(naifId)] ? RINGS[Number(naifId)] : null;

// An annulus in the local XZ plane, its UVs running radially: u = 0 at the
// inner edge, 1 at the outer (RingGeometry's own UVs are planar).
export function ringGeometry(inner, outer, segments = 256) {
  const g = new THREE.RingGeometry(inner, outer, segments, 1);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i));
    uv.setXY(i, (r - inner) / (outer - inner), 0.5);
  }
  g.rotateX(-Math.PI / 2); // from the XY plane (normal +Z) to XZ (normal +Y)
  return g;
}

export async function loadRingTexture(texture) {
  const t = await new THREE.TextureLoader().loadAsync(`/images/${texture.rings}`);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// How the rings scatter sunlight. A ring is a layer of particles, not a solid
// surface, so neither face is Lambertian:
// - Lit face: Lommel-Seeliger, brightness ~ mu0 / (mu0 + mu) (mu0, mu: the
//   cosines of the Sun's and the viewer's angles from the ring normal). It
//   stays bright with the Sun low, where Lambert's mu0 would black the rings
//   out. Applied as a factor 2 / (mu0 + mu) on three's Lambert term (1 face-on).
// - Unlit face: single scattering through a slab. With coverage a (the map's
//   alpha) the optical depth is tau = -ln(1 - a), and the light scattered out
//   the far side goes as tau * (1 - a). Blending multiplies the colour by a
//   again, so the shader adds tau * (1 - a) / a of the light. The ambient
//   fill drops to RING_UNLIT_AMBIENT there, as on a body's night side
//   (body-lighting.js); left at full, it made the unlit B ring read at more
//   than half its sunlit brightness.
// The Sun is the first directional light, or in the Solar System view the
// point light at its centre (central-sun.js); the planet's shadow dims both.
export function applyRingScattering(material, transmission = RING_TRANSMISSION) {
  addShaderPatch(material, `ring-scattering-${transmission}`, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0 || NUM_POINT_LIGHTS > 0
  {
    #if NUM_DIR_LIGHTS > 0
      vec3 ringSunDir = directionalLights[ 0 ].direction;
      vec3 ringLight = directionalLights[ 0 ].color;
    #else
      vec3 ringSunDir = normalize( pointLights[ 0 ].position + vViewPosition );
      vec3 ringLight = pointLights[ 0 ].color;
    #endif
    float ringMu0 = dot( normal, ringSunDir );
    float ringMu = max( dot( normal, normalize( vViewPosition ) ), 0.0 );
    reflectedLight.directDiffuse *= min( 2.0 / max( ringMu0 + ringMu, 1e-3 ), 4.0 );
    float ringA = clamp( diffuseColor.a, 0.001, 0.999 );
    float ringTau = - log( 1.0 - ringA );
    float ringBack = smoothstep( 0.0, -0.02, ringMu0 );
    reflectedLight.indirectDiffuse *= mix( 1.0, ${RING_UNLIT_AMBIENT.toFixed(3)}, ringBack );
    #ifdef ECLIPSES
      ringLight *= eclipseLight;
    #endif
    reflectedLight.indirectDiffuse += ${transmission.toFixed(3)} * ringBack * ringTau * ( 1.0 - ringA ) / ringA
      * ringLight * BRDF_Lambert( diffuseColor.rgb );
  }
#endif`
    );
  });
}

// The ring's shadow, for the planet's material: uniforms shared with the Rings
// that cast it, filled each frame by Rings.updatePlanetShadow.
export function applyRingShadow(material, uniforms) {
  addShaderPatch(material, 'ring-shadow', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    declareUniforms(
      shader,
      `uniform sampler2D uRingMap;
uniform vec3 uRingCenter;
uniform vec3 uRingNormal;
uniform float uRingInner;
uniform float uRingOuter;
uniform float uRingOn;
float ringShadowAt( vec3 p, vec3 l ) {
  if ( uRingOn < 0.5 ) return 1.0;
  float ln = dot( l, uRingNormal );
  if ( abs( ln ) < 1e-4 ) return 1.0;
  float t = dot( uRingCenter - p, uRingNormal ) / ln;
  if ( t <= 0.0 ) return 1.0;
  float r = length( p + t * l - uRingCenter );
  if ( r < uRingInner || r > uRingOuter ) return 1.0;
  float a = texture2D( uRingMap, vec2( ( r - uRingInner ) / ( uRingOuter - uRingInner ), 0.5 ) ).a;
  return pow( clamp( 1.0 - a, 0.0, 1.0 ), ${RING_SHADOW_TAU_SCALE.toFixed(6)} / max( abs( ln ), 0.02 ) );
}`
    );
    dimSunLight(shader, 'directLight.color *= ringShadowAt( geometryPosition, directLight.direction );');
  });
}

const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

export default class Rings {
  // map       from loadRingTexture
  // spec      RINGS entry
  // kmToWorld scene units per km
  // eclipse   eclipse uniforms (the planet's shadow), or null
  constructor({ map, spec, kmToWorld, eclipse = null }) {
    this.material = new THREE.MeshStandardMaterial({
      map,
      color: new THREE.Color().setScalar(RING_BRIGHTNESS_GAIN),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 1,
      metalness: 0,
    });
    // The eclipse patch goes first: the glow reads its eclipseLight.
    if (eclipse) applyEclipses(this.material, eclipse);
    applyRingScattering(this.material);
    this.eclipse = eclipse;
    this.innerWorld = spec.innerKm * kmToWorld;
    this.outerWorld = spec.outerKm * kmToWorld;
    this.mesh = new THREE.Mesh(ringGeometry(this.innerWorld, this.outerWorld), this.material);
    this.mesh.name = 'rings';
    // For the planet's material (applyRingShadow).
    this.shadowUniforms = {
      uRingMap: { value: map },
      uRingCenter: { value: new THREE.Vector3() },
      uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
      uRingInner: { value: this.innerWorld },
      uRingOuter: { value: this.outerWorld },
      uRingOn: { value: 1 },
    };
  }

  // Per frame, with the final camera: where the rings are, in view space, for
  // their shadow on the planet. World transforms, so it works as a child of
  // the body view's group and when drawn above true size (min-size.js).
  updatePlanetShadow(camera) {
    const u = this.shadowUniforms;
    this.mesh.updateWorldMatrix(true, false);
    this.mesh.matrixWorld.decompose(_c, _q, _s);
    u.uRingNormal.value.set(0, 1, 0).applyQuaternion(_q).transformDirection(camera.matrixWorldInverse);
    u.uRingCenter.value.copy(_c).applyMatrix4(camera.matrixWorldInverse);
    u.uRingInner.value = this.innerWorld * _s.x;
    u.uRingOuter.value = this.outerWorld * _s.x;
    u.uRingOn.value = getPref('eclipses') ? 1 : 0;
  }

  // Per frame: the planet ({ pos, radius }, world) shadows the rings. sunPos
  // and the camera as for updateEclipseUniforms.
  updateShadow({ sunPos, sunRadius, planet, camera }) {
    if (this.eclipse) updateEclipseUniforms(this.eclipse, { sunPos, sunRadius, occluders: [planet], camera });
  }

  dispose() {
    this.mesh.geometry.dispose();
    if (this.material.map) this.material.map.dispose();
    this.material.dispose();
  }
}
