// Real day/night lighting for a body's MeshStandardMaterial (#10, #28):
// city lights on the night side, and moonlight or earthshine there instead of
// the flat ambient fill. Used by the system view (BarycenterModel), for a body
// and for its cloud layer, which shares the body's uniforms.

import * as THREE from 'three';

import addShaderPatch, { declareUniforms } from './shader-patch';

// Day/night blend for a body with a night-lights (emissive) map — Earth. Gated
// on the sine of the Sun's elevation at each surface point (dot of the surface
// normal with the direction to the Sun): lights are fully off just past the
// terminator (NIGHT_LIGHTS_OFF) and fade to full by NIGHT_LIGHTS_ON (~9° below
// the horizon, roughly nautical twilight), so they never show in daylight and
// don't switch on as a hard line.
const NIGHT_LIGHTS_OFF = 0.02;
const NIGHT_LIGHTS_ON = -0.15;
const NIGHT_LIGHTS_INTENSITY = 1.4;
// Fraction of the scene ambient kept on a night side lit by reflected light
// (below). Ambient exists so dark hemispheres still read; where moonlight or
// earthshine does that job, only a faint floor remains, so a new-moon night
// is properly dark and a full-moon night is lit from the Moon's side only.
const NIGHT_AMBIENT_SCALE = 0.03;

// The night-lights slot below the near tier: black, so nothing glows, and the
// material's shader is the same with or without the real map.
export const NO_LIGHTS = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
NO_LIGHTS.needsUpdate = true;

// Patch `material` for real day/night lighting:
//   - a night-lights emissive map shown only on the side facing away from the
//     Sun (Earth), when `nightLights`. The map itself is a level-of-detail
//     texture (near tier only); until then the slot holds NO_LIGHTS;
//   - ambient dimmed to NIGHT_AMBIENT_SCALE on the night side, plus reflected
//     light (moonlight / earthshine) from `uReflDirView`, when `reflected`.
// Patches only the emissive and lights-end chunks, so the rest of the lighting
// is untouched. Returns the uniforms the render loop updates each frame:
// uSunDirView and uReflDirView are unit directions in VIEW space (matching the
// shader's normals); uReflColor is the reflected light's colour × intensity.
// uSunDirView must track the Sun light so every terminator lines up. With
// eclipses (eclipses.js) on the same material, a deep eclipse counts as night.
// Pass
// another material's `uniforms` to light this one with them (a cloud layer
// over its body).
export default function applyBodyLighting(material, { nightLights = false, reflected = false, uniforms = null } = {}) {
  if (nightLights) {
    // The night map is sRGB-encoded (BodyLod tags it). Left untagged, its
    // near-black pixels would be read as brighter linear values and, being
    // additive, haze the whole night side grey instead of leaving dark ground
    // between lights.
    material.emissiveMap = NO_LIGHTS;
    material.emissive = new THREE.Color(0xffffff);
    material.emissiveIntensity = NIGHT_LIGHTS_INTENSITY;
  }

  const u = uniforms || {
    uSunDirView: { value: new THREE.Vector3(0, 0, 1) },
    uReflDirView: { value: new THREE.Vector3(0, 0, 1) },
    uReflColor: { value: new THREE.Color(0, 0, 0) },
  };
  const key = `body-lighting:${nightLights ? 'n' : ''}${reflected ? 'r' : ''}`;
  addShaderPatch(material, key, (shader) => {
    Object.assign(shader.uniforms, u);
    declareUniforms(shader, 'uniform vec3 uSunDirView;\nuniform vec3 uReflDirView;\nuniform vec3 uReflColor;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float sunElevation = dot( normalize( vNormal ), uSunDirView );
        float nightFactor = 1.0 - smoothstep( ${NIGHT_LIGHTS_ON.toFixed(3)}, ${NIGHT_LIGHTS_OFF.toFixed(3)}, sunElevation );
        #ifdef ECLIPSES
        nightFactor = max( nightFactor, eclipseNight ); // a deep eclipse is night (eclipses.js)
        #endif
        ${nightLights ? 'totalEmissiveRadiance *= nightFactor;' : ''}`
      )
      // Night side: ambient down to a floor, reflected light added as a
      // directional light would be (irradiance × Lambert), both through the
      // same twilight band as the city lights.
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        ${reflected ? `reflectedLight.indirectDiffuse *= mix( 1.0, ${NIGHT_AMBIENT_SCALE.toFixed(3)}, nightFactor );
        reflectedLight.directDiffuse += nightFactor * uReflColor * saturate( dot( normal, uReflDirView ) ) * BRDF_Lambert( diffuseColor.rgb );` : ''}`
      );
  });
  return u;
}
