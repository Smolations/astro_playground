// Test seam for the headless e2e and review suites (#34).
//
// In development builds, the live view publishes itself as `window.__astro`:
// { view: 'system' | 'body', model, scene, camera, controls, renderer, gui,
// THREE, lod } (lod: the level-of-detail monitor, for texture memory). The
// page helpers in scripts/render/page-helpers.js read it to pin the clock,
// render a frame on demand and measure the scene. This replaces
// reaching the model through React fiber internals, which broke whenever the
// component tree changed.
//
// Production builds compile this to a no-op.

import * as THREE from 'three';

import { lodMonitor } from './lod';

export function exposeForTests(handle) {
  if (!import.meta.env.DEV) return;
  window.__astro = { ...handle, THREE, lod: lodMonitor };
}
