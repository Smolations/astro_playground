import * as THREE from 'three';

import { AU_KM, falloffFactor } from './sunlight';

// The Sun at the centre of the Solar System view (#4).
//
// In a planet's system the Sun is far away, so one directional light from its
// direction lights every body alike, scaled once for the system's distance.
// Among the planets it sits in the middle: each planet is lit from its own
// direction, at its own distance. So here:
//
// - The light is a point light at the Sun's true position, with no distance
//   attenuation (three's would floor at 0.01 of a scene unit, which clips
//   Mercury under the True mode).
// - Each body's falloff (the view's brightness mode, sunlight.js) scales its
//   own material colour instead: the same as scaling both the sunlight and
//   the ambient fill reaching that body, as the planet views do for theirs.
//   Night lights (emissive) are left alone, as they are there.
// - The Sun itself is unlit (it is the light) and drawn with a glow that
//   stays at least GLOW_MIN_PX across, so it reads from Neptune.

const GLOW_RADII = 6;
const GLOW_MIN_PX = 28;
const GLOW_TEXTURE_PX = 128;
// The Sun's surface, brighter than any lit body (it's displayed, not lit).
const SUN_COLOR_GAIN = 1.6;

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = GLOW_TEXTURE_PX;
  const g = c.getContext('2d');
  const r = GLOW_TEXTURE_PX / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, 'rgba(255, 246, 220, 1)');
  grad.addColorStop(0.18, 'rgba(255, 220, 150, 0.55)');
  grad.addColorStop(0.45, 'rgba(255, 170, 70, 0.12)');
  grad.addColorStop(1, 'rgba(255, 140, 40, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, GLOW_TEXTURE_PX, GLOW_TEXTURE_PX);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// The material for the Sun's own sphere: unlit, so it shows its map at full
// brightness whatever the lights do. BodyLod swaps its `map` by tier.
export function sunMaterial() {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(SUN_COLOR_GAIN) });
}

export default class CentralSun {
  constructor({ scene, intensity, sunEntry }) {
    this.entry = sunEntry;
    this.light = new THREE.PointLight(0xffffff, intensity, 0, 0);
    scene.add(this.light);
    this.glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
      })
    );
    this.glow.name = 'sun-glow';
    scene.add(this.glow);
  }

  // Per frame, once bodies are positioned. `entries` are the lit orbit entries
  // (everything but the Sun); each carries `parts` [{ material, base }] to
  // scale. Returns the Sun's world position.
  update({ entries, scale, settings, camera, viewportHeight }) {
    const sunPos = this.entry.mesh.position;
    this.light.position.copy(sunPos);
    entries.forEach((e) => {
      const au = e.mesh.position.distanceTo(sunPos) / scale / AU_KM;
      e.sunAu = au;
      e.sunFactor = falloffFactor(au, settings);
      e.parts.forEach((p) => p.material.color.setScalar(p.base * e.sunFactor));
    });

    // Glow: GLOW_RADII of the Sun, or GLOW_MIN_PX on screen, whichever is
    // larger (world size of a device pixel at the Sun's distance).
    const d = camera.position.distanceTo(sunPos);
    const worldPerPx = (2 * d * Math.tan((camera.fov * Math.PI) / 360)) / viewportHeight;
    const radius = Math.max(GLOW_RADII * this.entry.worldRadius, (GLOW_MIN_PX / 2) * worldPerPx);
    this.glow.position.copy(sunPos);
    this.glow.scale.setScalar(2 * radius);
    return sunPos;
  }

  dispose() {
    this.glow.material.map.dispose();
    this.glow.material.dispose();
  }
}
