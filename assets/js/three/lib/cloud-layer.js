// A body's cloud layer (#28 item 4; Earth): a slightly larger shell over the
// body, with the cloud map as its alpha, drifting slowly against the surface.
//
// The shell reuses the body's current sphere (scaled up), so its detail always
// matches the body's. Its map has its own level of detail at every tier (the
// 64 and 512 px variants, then the full map), driven by the body's on-screen
// size, so clouds never pop in at the near tier. It is lit like the body (the
// caller can pass the body's day/night uniforms): dark on the night side and
// moonlit at full moon, and it hides the city lights it covers.
//
// The map is a single real snapshot, not the clouds at the displayed time. The
// drift is a stylised single rate, so the layer visibly moves against the
// ground; real clouds move in many directions and form and dissolve.

import * as THREE from 'three';

import { BodyLod, loadTierSet } from './lod';
import applyBodyLighting from './body-lighting';
import { applyEclipses } from './eclipses';
import { get as getPref } from '../../lib/preferences';

// Shell radius / body radius. Real cloud tops are ~10 km up (1.0016 for
// Earth); this is higher so the shell stays clear of the low-poly far-tier
// sphere's facets and the depth buffer at a distance.
export const CLOUD_ALTITUDE = 1.008;

// Eastward drift against the surface, deg/day: about mid-latitude westerlies
// (~15 m/s, ~1300 km/day at the equator's scale).
export const CLOUD_DRIFT_DEG_PER_DAY = 10;

const LOD_OPTIONS = { mapSlot: 'alphaMap' };
const cloudTexture = (texture) => ({ map: texture.clouds });

// Load a tier of the cloud map, as BodyLod's `initial`.
export async function loadCloudTier(tier, texture) {
  return { tier, set: await loadTierSet(tier, cloudTexture(texture), LOD_OPTIONS) };
}

export const hasClouds = (texture) => !!(texture && texture.clouds);

export default class CloudLayer {
  // name      the body's name (the layer's LoD is "<name> (clouds)")
  // texture   the body's texture record (uses its `clouds` field)
  // under     the body's mesh: the shell copies its geometry
  // initial   from loadCloudTier, so the layer opens textured
  // lighting  options for applyBodyLighting ({ reflected, uniforms }), or null
  // eclipse   the body's eclipse uniforms (eclipses.js), so shadows fall on
  //           the clouds too; or null
  constructor({ name, texture, under, initial = null, lighting = null, eclipse = null }) {
    this.under = under;
    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 1,
      metalness: 0,
      transparent: true,
      depthWrite: false,
    });
    if (lighting) applyBodyLighting(this.material, lighting);
    if (eclipse) applyEclipses(this.material, eclipse);
    this.mesh = new THREE.Mesh(under.geometry, this.material);
    this.mesh.scale.setScalar(CLOUD_ALTITUDE);
    this.mesh.visible = false;
    this.lod = new BodyLod({
      name: `${name} (clouds)`,
      texture: cloudTexture(texture),
      mesh: this.mesh,
      initial,
      ...LOD_OPTIONS,
    });
  }

  // Per frame, after the body's own LoD update: `px` is the body's on-screen
  // radius. With the clouds setting off, the layer hides and loads nothing.
  update(px) {
    const on = getPref('clouds');
    if (on) this.lod.update(px);
    this.mesh.geometry = this.under.geometry;
    this.mesh.visible = on && !!this.material.alphaMap;
  }

  // Grow with the body when it's drawn above true size (min-size.js).
  inflate(s) {
    this.mesh.scale.setScalar(CLOUD_ALTITUDE * s);
  }

  // Drift angle (rad) after `days` of simulated time.
  static driftRad(days) {
    return (CLOUD_DRIFT_DEG_PER_DAY * days * Math.PI) / 180;
  }

  dispose() {
    this.lod.dispose();
    this.material.dispose();
  }
}
