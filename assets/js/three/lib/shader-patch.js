import * as THREE from 'three';

// Several independent patches to one material's built-in shader.
//
// three.js gives a material one onBeforeCompile hook, and by default keys its
// compiled program on that hook's source text. Two materials patched by the
// same closure with different options (Earth with night lights, the Moon
// without) would then share a key, so one could silently get the other's
// program. Each patch here carries its own key, and the material's cache key
// lists the keys of every patch applied to it, in order.

export default function addShaderPatch(material, key, patch) {
  const patches = material.userData.shaderPatches || (material.userData.shaderPatches = []);
  patches.push({ key, patch });
  material.onBeforeCompile = (shader) => patches.forEach((p) => p.patch(shader));
  material.customProgramCacheKey = () => patches.map((p) => p.key).join('|');
  material.needsUpdate = true;
}

// Declare uniforms at the top of the fragment shader (after <common>).
export function declareUniforms(shader, decls) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${decls}`);
}

// Dim the Sun's light, wherever three's lighting loop computes it: run
// `statement` (GLSL, e.g. "directLight.color *= eclipseLight;") right after
// each directional and point light's info is filled in. The Sun is the
// directional light in a planet's system and the body view, the point light
// among the planets (central-sun.js); a view has one or the other. Inside the
// statement, directLight.direction is the unit direction to the light (view
// space) and geometryPosition the fragment's position. Several patches can
// each add a statement: the first expands the chunk, the rest find its lines.
const DIR_LIGHT_LINE = 'getDirectionalLightInfo( directionalLight, directLight );';
const POINT_LIGHT_LINE = 'getPointLightInfo( pointLight, geometryPosition, directLight );';

export function dimSunLight(shader, statement) {
  let fs = shader.fragmentShader;
  if (fs.includes('#include <lights_fragment_begin>')) {
    fs = fs.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin);
  }
  if (!fs.includes(DIR_LIGHT_LINE) || !fs.includes(POINT_LIGHT_LINE)) {
    throw new Error('dimSunLight: three.js lighting chunk changed');
  }
  shader.fragmentShader = fs
    .split(DIR_LIGHT_LINE).join(`${DIR_LIGHT_LINE}\n\t\t${statement}`)
    .split(POINT_LIGHT_LINE).join(`${POINT_LIGHT_LINE}\n\t\t${statement}`);
}
