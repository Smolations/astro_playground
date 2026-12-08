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
