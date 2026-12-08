// Dynamic level of detail (#30): never pay for detail that isn't visible.
//
// One metric for every view: a body's radius on screen, in device pixels (the
// same quantity the findability markers fade by). It picks a tier:
//
//   far   64 px colour thumbnail (lod/64/), low-poly sphere
//   mid   512 px colour map (lod/512/), medium sphere
//   near  the full map plus detail maps (night lights, normal map, ocean
//         mask), full sphere
//
// A body promotes when its radius reaches a tier's threshold and drops back
// only below HYSTERESIS × that threshold, so it doesn't flicker at a boundary.
// A higher tier loads on demand and swaps in place once ready; until then the
// body keeps what it has. Thresholds, the tier cap and the segments per tier
// are user settings (the lod_* preferences), read live.
//
// Textures are shared through a reference-counted cache and freed when no body
// uses them (on a drop, if lod_release_textures, and when a view unmounts).
// The thumbnails come from tools/textures/variants.py; a missing variant falls
// back to the full map, so the app works without them, just without savings.

import * as THREE from 'three';

import util from '../util';
import { get as getPref } from '../../lib/preferences';

export const TIERS = ['far', 'mid', 'near'];
export const HYSTERESIS = 0.8;
const VARIANT_WIDTH = { far: 64, mid: 512 };
const rank = (tier) => TIERS.indexOf(tier);

// A sphere of `worldRadius` at `position`: its radius on screen, in device
// pixels (small-angle; plenty for picking a tier).
export function projectedRadiusPx(worldRadius, position, camera, viewportHeight) {
  const dist = camera.position.distanceTo(position);
  if (dist <= worldRadius) return Infinity;
  const fovRad = (camera.fov * Math.PI) / 180;
  return (worldRadius / dist) * (viewportHeight / (2 * Math.tan(fovRad / 2)));
}

// The tier for a body of `px` on-screen radius that currently shows `current`
// (null before its first tier). Thresholds of tiers at or below `current` get
// the hysteresis discount, so holding a tier is easier than reaching it.
export function targetTier(px, current = null) {
  const thresholds = [0, getPref('lod_mid_px'), getPref('lod_near_px')];
  const cur = current ? rank(current) : -1;
  let t = 0;
  for (let i = 1; i < TIERS.length; i++) {
    const limit = i <= cur ? thresholds[i] * HYSTERESIS : thresholds[i];
    if (px >= limit) t = i;
  }
  return TIERS[Math.min(t, rank(getPref('lod_max_tier')))];
}

// --- shared texture cache ---

const cache = new Map(); // url -> { promise, texture, bytes, refs }

function acquire(url) {
  let c = cache.get(url);
  if (!c) {
    c = { refs: 0, texture: null, bytes: 0 };
    c.promise = util.loadTexture(url).then((tex) => {
      c.texture = tex;
      const { width = 0, height = 0 } = tex.image || {};
      c.bytes = Math.round((width * height * 4 * 4) / 3); // RGBA + mipmaps
      return tex;
    });
    c.promise.catch(() => cache.delete(url));
    cache.set(url, c);
  }
  c.refs++;
  return c.promise;
}

function release(url) {
  const c = cache.get(url);
  if (!c || --c.refs > 0) return;
  cache.delete(url);
  c.promise.then((tex) => tex.dispose()).catch(() => {});
}

// Load the first URL that works; resolves { url, texture } or null.
async function acquireFirst(urls) {
  for (const url of urls) {
    try {
      return { url, texture: await acquire(url) };
    } catch (e) {
      // Try the next (a missing variant falls back to the full map).
    }
  }
  return null;
}

// --- monitoring (the LoD overlay, and the e2e suite) ---

const active = new Set(); // live BodyLods

export const lodMonitor = {
  frameMs: 0,
  renderer: null,
  // Call once per frame with the frame's delta (s): keeps a smoothed frame time.
  frame(deltaSeconds, renderer) {
    const ms = deltaSeconds * 1000;
    this.frameMs = this.frameMs ? this.frameMs * 0.9 + ms * 0.1 : ms;
    this.renderer = renderer;
  },
  textureBytes: () => [...cache.values()].reduce((sum, c) => sum + c.bytes, 0),
  bodies: () => [...active],
};

// --- one body ---

// The textures a tier loads: slot -> candidate URLs, first that loads wins.
// The record's `map` goes in `mapSlot` (`map`, or `alphaMap` for a cloud
// layer); `detail` maps the near tier's extra material slots to record fields.
function tierAssets(tier, texture, detail, mapSlot) {
  if (!texture || !texture.map) return {};
  const full = `/images/${texture.map}`;
  if (tier !== 'near') return { [mapSlot]: [`/images/lod/${VARIANT_WIDTH[tier]}/${texture.map}`, full] };
  const assets = { [mapSlot]: [full] };
  Object.entries(detail).forEach(([slot, field]) => {
    if (texture[field]) assets[slot] = [`/images/${texture[field]}`];
  });
  return assets;
}

// Load a tier's textures: resolves { slot: { url, texture } }, holding a cache
// reference to each until released. Slots that fail to load are left out.
export async function loadTierSet(tier, texture, { detail = {}, srgb = [], mapSlot = 'map' } = {}) {
  const pairs = await Promise.all(
    Object.entries(tierAssets(tier, texture, detail, mapSlot)).map(async ([slot, urls]) => [slot, await acquireFirst(urls)])
  );
  const set = {};
  pairs.forEach(([slot, got]) => {
    if (!got) return;
    if (srgb.includes(slot)) got.texture.colorSpace = THREE.SRGBColorSpace;
    set[slot] = got;
  });
  return set;
}

const releaseSet = (set) => Object.values(set).forEach(({ url }) => release(url));

export class BodyLod {
  // name           label for the overlay and tests
  // texture        the body's texture record from the API (or null)
  // mesh           the body's mesh; its material and geometry get swapped
  // makeGeometry   (segments) => a new geometry for this body; without it the
  //                mesh's geometry is left alone (a cloud layer borrows its body's)
  // detail         near-tier detail maps, { materialSlot: textureField }
  // placeholders   slot -> texture to use when the tier has none (e.g. a black
  //                night-lights map, so the material's shader never changes)
  // srgb           slots holding sRGB-encoded data (night lights)
  // mapSlot        the material slot for the record's `map` (default `map`)
  // initial        { tier, set } from loadTierSet, shown at once, so a view
  //                opens textured; without it the body starts bare
  constructor({
    name, texture, mesh, makeGeometry = null, detail = {}, placeholders = {}, srgb = [], mapSlot = 'map', initial = null,
  }) {
    Object.assign(this, { name, texture, mesh, makeGeometry, detail, placeholders, srgb, mapSlot });
    this.tier = null; // what's shown
    this.want = null; // what the last update asked for
    this.px = 0;
    this.loaded = {}; // tier -> { slot: { url, texture } }
    this.loading = {}; // tier -> promise
    this.geometries = new Map(); // segments -> geometry
    this.segments = null;
    this.disposed = false;
    active.add(this);
    const start = initial ? initial.tier : 'far';
    if (initial) this.loaded[start] = initial.set;
    this.want = start;
    this.apply(start);
  }

  // Per frame: pick the tier for `px` and move toward it.
  update(px) {
    this.px = px;
    this.want = targetTier(px, this.tier);
    if (this.want !== this.tier) {
      if (this.loaded[this.want]) this.apply(this.want);
      else this.load(this.want);
    }
    const seg = getPref(`lod_segments_${this.tier}`);
    if (this.tier && seg !== this.segments) this.setGeometry(seg);
  }

  // True when nothing is loading and the shown tier is the wanted one.
  get settled() {
    return this.want === this.tier && !Object.keys(this.loading).length;
  }

  load(tier) {
    if (this.loaded[tier]) return Promise.resolve();
    if (this.loading[tier]) return this.loading[tier];
    const p = loadTierSet(tier, this.texture, this).then((set) => {
      delete this.loading[tier];
      if (this.disposed) return releaseSet(set);
      this.loaded[tier] = set;
      // A load that finished after the body moved on is dropped, unless kept.
      if (this.want !== tier && rank(tier) > rank(this.want) && getPref('lod_release_textures')) {
        this.releaseTier(tier);
      } else if (this.want === tier) {
        this.apply(tier);
      }
    });
    this.loading[tier] = p;
    return p;
  }

  // Show `tier`: each slot takes the best texture loaded at or below it.
  apply(tier) {
    const material = this.mesh.material;
    const slots = new Set([this.mapSlot, ...Object.keys(this.detail), ...Object.keys(this.placeholders)]);
    let changed = false;
    slots.forEach((slot) => {
      let tex = null;
      for (let i = rank(tier); i >= 0 && !tex; i--) {
        const got = this.loaded[TIERS[i]] && this.loaded[TIERS[i]][slot];
        if (got) tex = got.texture;
      }
      tex = tex || this.placeholders[slot] || null;
      if (material[slot] !== tex) {
        material[slot] = tex;
        changed = true;
      }
    });
    if (changed) material.needsUpdate = true;
    this.tier = tier;
    this.setGeometry(getPref(`lod_segments_${tier}`));

    if (getPref('lod_release_textures')) {
      TIERS.slice(rank(tier) + 1).forEach((t) => this.releaseTier(t));
    }
  }

  setGeometry(segments) {
    this.segments = segments;
    if (!this.makeGeometry) return;
    let g = this.geometries.get(segments);
    if (!g) {
      g = this.makeGeometry(segments);
      this.geometries.set(segments, g);
    }
    this.mesh.geometry = g;
    // Keep only the geometries a tier currently uses.
    const inUse = new Set(TIERS.map((t) => getPref(`lod_segments_${t}`)));
    this.geometries.forEach((geom, seg) => {
      if (!inUse.has(seg) && geom !== g) {
        geom.dispose();
        this.geometries.delete(seg);
      }
    });
  }

  releaseTier(tier) {
    const set = this.loaded[tier];
    if (!set) return;
    delete this.loaded[tier];
    releaseSet(set);
  }

  dispose() {
    this.disposed = true;
    active.delete(this);
    TIERS.forEach((t) => this.releaseTier(t));
    this.geometries.forEach((g) => g.dispose());
    this.geometries.clear();
  }
}
