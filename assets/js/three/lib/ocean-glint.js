// Ocean glint (#28 item 4): the Sun's reflection off open water. A specular
// mask (white = water, black = land) sets the material's roughness per pixel:
// land keeps the material's roughness (fully matte), water takes a smoother
// value from the ocean_glint setting, so the Sun leaves a bright spot on the
// sea and none on land. Physically a specular map, wired through three's
// roughness slot: the map is a near-tier detail (three/lib/lod.js), and below
// that tier the slot holds NO_OCEAN, so the shader never changes.

import * as THREE from 'three';

import addShaderPatch, { declareUniforms } from './shader-patch';
import { get as getPref } from '../../lib/preferences';

// Water roughness at full glint (ocean_glint = 1). Lower is a smaller, hotter
// spot. Chosen by eye from a sweep at the Focus framing: about 0.35 (the
// default glint, 0.8) gives a soft bright patch like sunglint seen from orbit;
// 0.25 is already a hot spot. Real calm sea is smoother, but at this scale a
// point reads worse than a patch.
const MIN_OCEAN_ROUGHNESS = 0.2;

// The specular slot below the near tier: black, so everything is land (matte).
export const NO_OCEAN = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
NO_OCEAN.needsUpdate = true;

// Water roughness for a glint strength in [0, 1] (0 = as matte as land).
export const oceanRoughness = (glint) => 1 - glint * (1 - MIN_OCEAN_ROUGHNESS);

// Patch `material` so its roughness map is read as a water mask. Returns the
// uniforms to refresh each frame with updateOceanGlint.
export function applyOceanGlint(material) {
  const uniforms = { uOceanRoughness: { value: 1 } };
  material.roughnessMap = NO_OCEAN;
  addShaderPatch(material, 'ocean-glint', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    declareUniforms(shader, 'uniform float uOceanRoughness;');
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `float roughnessFactor = roughness;
      #ifdef USE_ROUGHNESSMAP
        roughnessFactor = mix( roughness, uOceanRoughness, texture2D( roughnessMap, vRoughnessMapUv ).g );
      #endif`
    );
  });
  return uniforms;
}

// Per frame: follow the ocean_glint setting.
export function updateOceanGlint(uniforms) {
  uniforms.uOceanRoughness.value = oceanRoughness(getPref('ocean_glint'));
}
