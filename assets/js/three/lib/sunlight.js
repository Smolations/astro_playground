// How bright sunlight is drawn, shared by the system and single-body views.
//
// Received sunlight falls off as 1/r². Taken literally, the spread is
// unviewable: Mercury gets about 6.6× Earth's sunlight and Neptune about 1/900
// (near-black). Each view therefore picks a brightness MODE:
//
//   Showcase    every body lit as if at 1 AU: bright on its day side regardless
//               of distance (factor 1).
//   Compressed  falloff raised to a power, (1/r²)^k. Outer bodies read dimmer
//               but stay legible. With k = 0.25, Jupiter is about 0.44×,
//               Saturn 0.32×, Neptune 0.18× and Mercury 1.6×.
//   True        the literal 1/r² (k = 1).
//
// Both views offer every mode. They differ only in which mode is pre-selected
// (DEFAULT_MODE), chosen for the best default look in that view. The exponent
// k is one shared setting, persisted like the time scale, so a value tuned in
// one view carries to the other and survives a reload. The mode is not
// persisted: each view opens in its own default.

export const AU_KM = 149597870.7;

export const MODES = ['Showcase', 'Compressed', 'True'];
export const DEFAULT_MODE = { system: 'Compressed', body: 'Showcase' };

export const COMPRESSION_MIN = 0;
export const COMPRESSION_MAX = 1;
const COMPRESSION_DEFAULT = 0.25;
const STORAGE_KEY = 'astro.sunCompression';

function loadCompression() {
  try {
    const v = parseFloat(window.localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(v)) return Math.min(COMPRESSION_MAX, Math.max(COMPRESSION_MIN, v));
  } catch (e) {
    // localStorage unavailable: fall through to the default.
  }
  return COMPRESSION_DEFAULT;
}

function saveCompression(v) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(v));
  } catch (e) {
    // Non-fatal: the in-memory value still applies this session.
  }
}

// Per-view brightness state. `view` is 'system' or 'body'.
export function createSunlightSettings(view) {
  return {
    mode: DEFAULT_MODE[view] || 'Compressed',
    compression: loadCompression(),
    readout: '',
  };
}

// Light-intensity multiplier for a body at `au` from the Sun.
export function falloffFactor(au, settings) {
  if (!(au > 0) || settings.mode === 'Showcase') return 1;
  const irradiance = 1 / (au * au);
  const k = settings.mode === 'True' ? 1 : settings.compression;
  return Math.pow(irradiance, k);
}

// "1.03× Earth's" / "4.6× Earth's" / "1/893 of Earth's": the literal ratio.
export function formatIrradiance(au) {
  const e = 1 / (au * au);
  let ratio;
  if (e >= 0.5 && e < 2) ratio = `${e.toFixed(2)}× Earth's`; // near 1 AU: show the seasonal swing
  else if (e >= 1) ratio = `${e.toFixed(e >= 10 ? 0 : 1)}× Earth's`;
  else {
    const inv = 1 / e;
    ratio = `1/${inv >= 10 ? Math.round(inv) : inv.toFixed(1)} of Earth's`;
  }
  return `${ratio} (${au.toFixed(au < 10 ? 2 : 1)} AU)`;
}

// Add the brightness controls to a lil-gui panel: mode, a live compression
// slider (enabled only in Compressed mode), and a read-only Sunlight readout of
// the literal irradiance. Changes apply on the next frame; the caller reads
// `settings` each frame or reacts through `onChange`.
export function addSunlightControls(gui, settings, onChange = () => {}) {
  const folder = gui.addFolder('Sunlight');
  const slider = folder
    .add(settings, 'compression', COMPRESSION_MIN, COMPRESSION_MAX, 0.01)
    .name('Compression k');
  const syncSlider = () => slider.enable(settings.mode === 'Compressed');

  folder.add(settings, 'mode', MODES).name('Brightness').onChange(() => {
    syncSlider();
    onChange();
  });
  slider.onChange((v) => {
    saveCompression(v);
    onChange();
  });
  // Move the slider below the mode dropdown (it was created first so the
  // dropdown's handler can reference it).
  folder.$children.appendChild(slider.domElement);
  folder.add(settings, 'readout').name('Received').listen().disable();

  syncSlider();
  folder.open();
  return folder;
}
