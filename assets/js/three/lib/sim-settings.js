// Global simulation settings shared across every animated view.
//
// The time-scale multiplier is deliberately GLOBAL: the base speed is already
// the same for every system (orbital motion via `ET_PER_WALL_SECOND`, body spin
// via `BODY_ET_PER_WALL_SECOND`), and this multiplier rides on top of it — so a
// single control paces whatever simulation is on screen, and the setting
// persists as you navigate between the system and single-body views. Render
// loops read `simSettings.timeScale` fresh each frame. It's the `time_scale`
// preference (#30): the top-center TimeScaleControl and the Settings dialog
// both write it through the preferences store, so it survives a reload.
//
// `baseEtPerWallSecond` is the ephemeris seconds advanced per wall-second at 1×
// for the *active* view. Orbit motion and body spin are calibrated to different
// base rates, so each view registers its own on mount; the control uses it only
// to show an approximate real→sim time mapping under the slider.

import { get as getPref, set as setPref, getSchema, subscribe as subscribePrefs } from '../../lib/preferences';

export const TIME_SCALE_MIN = getSchema().time_scale.min;
export const TIME_SCALE_MAX = getSchema().time_scale.max;

const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn(simSettings));

const simSettings = {
  timeScale: getPref('time_scale'),
  baseEtPerWallSecond: null, // set by the active view on mount
};

export function setTimeScale(value) {
  setPref('time_scale', value);
}

// Mirror the preference, however it changed (here, the Settings dialog, or the
// server copy arriving at boot).
subscribePrefs((key) => {
  if (key !== 'time_scale' && key !== '*') return;
  simSettings.timeScale = getPref('time_scale');
  notify();
});

// The active view registers its 1× base rate (ephemeris s / wall s) so the
// control can show the approximate real→sim time mapping for what's on screen.
export function setBaseEtPerWallSecond(rate) {
  if (Number.isFinite(rate) && rate > 0) {
    simSettings.baseEtPerWallSecond = rate;
    notify();
  }
}

// Clear the base rate so the control drops its real→sim hint. Used by views
// whose motion doesn't represent physical time (the isolated body showcase),
// where the time scale is just a spin-speed multiplier.
export function clearBaseEtPerWallSecond() {
  simSettings.baseEtPerWallSecond = null;
  notify();
}

// Subscribe to any settings change (for UI that mirrors the value). The
// callback receives the live settings object. Returns an unsubscriber.
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export default simSettings;
