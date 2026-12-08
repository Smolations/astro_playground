// Eclipses (#28 item 3): bodies shadow each other from the real Sun, in the
// system view. The Moon's umbra and penumbra cross Earth at a solar eclipse,
// Earth's shadow covers the Moon at a lunar one, and Jupiter's moons cast
// shadow dots on the planet.
//
// Analytic, not a shadow map. For each pixel, the shader measures how much of
// the Sun's disc each occluder covers, as seen from that point: the overlap
// of two discs of known angular radius and separation. That gives the umbra
// (Sun fully covered), the penumbra (partly covered) and annular eclipses
// exactly, at any scale. Shadow maps would need a resolution that AU-sized
// light frustums can't provide.
//
// Each frame the CPU picks, per body, the few occluders whose penumbra cone
// can reach it (none, on most frames), and hands their positions and radii to
// the shader in view space. Only the Sun's direct light is dimmed (the patch
// scales the directional light inside three's lighting loop). Ambient,
// moonlight and city lights keep their own rules, except that a deep eclipse
// counts as night: city lights come on in the Moon's umbra, and the eclipsed
// Moon drops to the night ambient floor (body-lighting.js reads eclipseNight).
//
// Earth's atmosphere bends red sunlight into its umbra, so a totally eclipsed
// Moon glows dull red (a "blood moon"). In reality that light is about 1e-4 of
// full sunlight; like moonlight, it is stylised and its strength is the
// eclipse_glow setting.
//
// The geometry uses true radii and positions, passed separately from the
// meshes, so a future exaggerated display scale (#4) can't distort shadows.

import * as THREE from 'three';

import addShaderPatch, { declareUniforms } from './shader-patch';
import { get as getPref } from '../../lib/preferences';

export const MAX_OCCLUDERS = 4;
// IAU 2015 nominal solar radius, km.
export const SUN_RADIUS_KM = 695700;
// Occluders whose atmosphere reddens their umbra, by NAIF id.
const ATMOSPHERE = new Set([399]);
// Colour of sunlight refracted through Earth's atmosphere (copper red).
const GLOW_COLOR = new THREE.Color(1.0, 0.3, 0.1);
// A deep eclipse counts as night between these covered fractions of the Sun.
const NIGHT_FROM = 0.85;

// --- the coverage math (CPU mirror of the shader, for picking and tests) ---

// Fraction of a disc of angular radius `a` (the Sun) covered by a disc of
// angular radius `b` whose centre is `c` away (radians, small angles).
export function coveredFraction(a, b, c) {
  if (c >= a + b) return 0;
  if (c <= Math.abs(a - b)) return Math.min(1, (b * b) / (a * a));
  const a2 = a * a;
  const b2 = b * b;
  const c2 = c * c;
  const lens =
    a2 * Math.acos(Math.min(1, Math.max(-1, (c2 + a2 - b2) / (2 * c * a)))) +
    b2 * Math.acos(Math.min(1, Math.max(-1, (c2 + b2 - a2) / (2 * c * b)))) -
    0.5 * Math.sqrt(Math.max(0, (-c + a + b) * (c + a - b) * (c - a + b) * (c + a + b)));
  return Math.min(1, Math.max(0, lens / (Math.PI * a2)));
}

// Angle between two directions, accurate for tiny angles (unlike acos(dot)).
function angleBetween(u, v) {
  return 2 * Math.asin(Math.min(1, u.distanceTo(v) / 2));
}

const _u = new THREE.Vector3();
const _v = new THREE.Vector3();

// Fraction of the Sun visible from point `p`, with occluders [{ pos, radius }].
export function sunVisibility(p, sunPos, sunRadius, occluders) {
  _u.copy(sunPos).sub(p);
  const dSun = _u.length();
  _u.divideScalar(dSun);
  const a = Math.asin(Math.min(1, sunRadius / dSun));
  return occluders.reduce((vis, o) => {
    _v.copy(o.pos).sub(p);
    const d = _v.length();
    if (d >= dSun) return vis;
    _v.divideScalar(d);
    const b = Math.asin(Math.min(1, o.radius / d));
    return vis * (1 - coveredFraction(a, b, angleBetween(_u, _v)));
  }, 1);
}

// The occluders whose penumbra can reach a body (centre `pos`, `radius`),
// deepest first, at most MAX_OCCLUDERS. Candidates: [{ pos, radius, ... }].
// The penumbra widens behind an occluder at (Rsun + R) / distance-to-Sun.
const _axis = new THREE.Vector3();
const _rel = new THREE.Vector3();
export function pickOccluders(pos, radius, candidates, sunPos, sunRadius) {
  const hits = [];
  candidates.forEach((o) => {
    _axis.copy(o.pos).sub(sunPos);
    const toSun = _axis.length();
    _axis.divideScalar(toSun);
    _rel.copy(pos).sub(o.pos);
    const behind = _rel.dot(_axis);
    if (behind <= 0) return; // the body is on the Sun's side of it
    const off = _rel.addScaledVector(_axis, -behind).length();
    const penumbra = o.radius + (behind * (sunRadius + o.radius)) / toSun;
    const margin = off - radius - penumbra;
    if (margin < 0) hits.push({ o, margin });
  });
  return hits.sort((x, y) => x.margin - y.margin).slice(0, MAX_OCCLUDERS).map((h) => h.o);
}

// --- the shader side ---

export function createEclipseUniforms() {
  return {
    uEclSun: { value: new THREE.Vector4() },
    uEclOcc: { value: Array.from({ length: MAX_OCCLUDERS }, () => new THREE.Vector4()) },
    uEclAtm: { value: new Array(MAX_OCCLUDERS).fill(0) },
    uEclCount: { value: 0 },
    uEclGlow: { value: new THREE.Color(0, 0, 0) },
  };
}

const COVERED_GLSL = `
float eclCovered( float a, float b, float c ) {
  if ( c >= a + b ) return 0.0;
  if ( c <= abs( a - b ) ) return min( 1.0, ( b * b ) / ( a * a ) );
  float a2 = a * a;
  float b2 = b * b;
  float c2 = c * c;
  float lens = a2 * acos( clamp( ( c2 + a2 - b2 ) / ( 2.0 * c * a ), -1.0, 1.0 ) )
    + b2 * acos( clamp( ( c2 + b2 - a2 ) / ( 2.0 * c * b ), -1.0, 1.0 ) )
    - 0.5 * sqrt( max( 0.0, ( -c + a + b ) * ( c + a - b ) * ( c - a + b ) * ( c + a + b ) ) );
  return clamp( lens / ( PI * a2 ), 0.0, 1.0 );
}`;

// Before the emissive chunk (so body-lighting's night factor can use it):
// eclipseVis (fraction of the Sun visible), eclipseNight (0..1, deep eclipse)
// and eclipseLight (the Sun light's colour factor, glow included).
const VISIBILITY_GLSL = `
  float eclipseVis = 1.0;
  float eclipseAtmVis = 1.0;
  {
    vec3 eclP = - vViewPosition;
    vec3 eclToSun = uEclSun.xyz - eclP;
    float eclDSun = length( eclToSun );
    eclToSun /= eclDSun;
    float eclA = asin( min( 1.0, uEclSun.w / eclDSun ) );
    for ( int i = 0; i < ${MAX_OCCLUDERS}; i ++ ) {
      if ( i >= uEclCount ) break;
      vec3 eclToOcc = uEclOcc[ i ].xyz - eclP;
      float eclD = length( eclToOcc );
      if ( eclD >= eclDSun ) continue;
      eclToOcc /= eclD;
      float eclB = asin( min( 1.0, uEclOcc[ i ].w / eclD ) );
      float eclC = 2.0 * asin( min( 1.0, 0.5 * length( eclToSun - eclToOcc ) ) );
      float eclKeep = 1.0 - eclCovered( eclA, eclB, eclC );
      eclipseVis *= eclKeep;
      if ( uEclAtm[ i ] > 0.5 ) eclipseAtmVis *= eclKeep;
    }
  }
  float eclipseNight = smoothstep( ${NIGHT_FROM.toFixed(2)}, 1.0, 1.0 - eclipseVis );
  vec3 eclipseLight = vec3( eclipseVis ) + uEclGlow * ( 1.0 - eclipseAtmVis );
`;

const DIR_LIGHT_LINE = 'getDirectionalLightInfo( directionalLight, directLight );';
const POINT_LIGHT_LINE = 'getPointLightInfo( pointLight, geometryPosition, directLight );';

// Patch `material` to be shadowed by the occluders in `uniforms` (share one
// set between a body and its cloud layer). Only the Sun's light is dimmed: the
// directional light in a planet's system, the point light at the centre of the
// Solar System view (central-sun.js). A view has one or the other.
export function applyEclipses(material, uniforms) {
  addShaderPatch(material, 'eclipses', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    declareUniforms(
      shader,
      `#define ECLIPSES
uniform vec4 uEclSun;
uniform vec4 uEclOcc[ ${MAX_OCCLUDERS} ];
uniform float uEclAtm[ ${MAX_OCCLUDERS} ];
uniform int uEclCount;
uniform vec3 uEclGlow;
${COVERED_GLSL}`
    );
    const lightsBegin = THREE.ShaderChunk.lights_fragment_begin;
    if (!lightsBegin.includes(DIR_LIGHT_LINE) || !lightsBegin.includes(POINT_LIGHT_LINE)) {
      throw new Error('eclipses: three.js lighting chunk changed');
    }
    const dim = (line) => `${line}\n\t\tdirectLight.color *= eclipseLight;`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <emissivemap_fragment>', `${VISIBILITY_GLSL}\n#include <emissivemap_fragment>`)
      .replace(
        '#include <lights_fragment_begin>',
        lightsBegin.replace(DIR_LIGHT_LINE, dim(DIR_LIGHT_LINE)).replace(POINT_LIGHT_LINE, dim(POINT_LIGHT_LINE))
      );
  });
}

// Per frame: load `uniforms` with the occluders of a body, in view space.
// sunPos / occluder positions are world-space; `camera` is the final camera.
const _view = new THREE.Vector3();
export function updateEclipseUniforms(uniforms, { sunPos, sunRadius, occluders, camera }) {
  const on = getPref('eclipses');
  const list = on ? occluders : [];
  _view.copy(sunPos).applyMatrix4(camera.matrixWorldInverse);
  uniforms.uEclSun.value.set(_view.x, _view.y, _view.z, sunRadius);
  list.forEach((o, i) => {
    _view.copy(o.pos).applyMatrix4(camera.matrixWorldInverse);
    uniforms.uEclOcc.value[i].set(_view.x, _view.y, _view.z, o.radius);
    uniforms.uEclAtm.value[i] = ATMOSPHERE.has(o.naifId) ? 1 : 0;
  });
  uniforms.uEclCount.value = list.length;
  uniforms.uEclGlow.value.copy(GLOW_COLOR).multiplyScalar(getPref('eclipse_glow'));
}
