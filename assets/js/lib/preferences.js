// App settings store (#30), shared by every view and the Settings dialog.
//
// The settings, with their defaults, ranges and labels, are declared in the
// committed priv/preferences.defaults.json. It's bundled here, so values are
// available synchronously from the first frame. The user's overrides live in
// the database behind /api/preferences. localStorage holds a copy as a fast,
// offline cache, so a reload starts from the last known values before the
// server answers.
//
//   get(key)          the effective value
//   set(key, value)   apply now; saved to the server shortly after (debounced)
//   subscribe(fn)     fn(key, value) on any change; key '*' after a bulk load
//
// load() runs once at boot: it fetches the server copy and migrates the two
// pre-#30 localStorage settings (astro.timeScale, astro.sunCompression).

import defaultsFile from '../../../priv/preferences.defaults.json';

const CACHE_KEY = 'astro.prefs';
const SAVE_DELAY_MS = 400;
// Pre-#30 localStorage keys and the settings that replace them.
const LEGACY_KEYS = { 'astro.timeScale': 'time_scale', 'astro.sunCompression': 'sun_compression' };

const schema = defaultsFile.settings;
let saved = {};
let values = {};
const listeners = new Set();
let unsent = {};
let timer = null;

const defaults = () => Object.fromEntries(Object.entries(schema).map(([k, s]) => [k, s.default]));

// The schema always comes from the bundled file: it's the same committed file
// the server reads, and the server's JSON object loses the file's key order,
// which the dialog lists settings in.
function apply(body) {
  saved = { ...body.saved };
  values = { ...defaults(), ...saved };
}

function readCache() {
  try {
    const c = JSON.parse(window.localStorage.getItem(CACHE_KEY) || 'null');
    if (c && c.saved) return c;
  } catch (e) {
    // Unavailable or corrupt: start from the defaults.
  }
  return { saved: {} };
}

function writeCache() {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify({ saved }));
  } catch (e) {
    // Non-fatal: the server copy still persists.
  }
}

const notify = (key, value) => listeners.forEach((fn) => fn(key, value));

// Coerce a value into its setting's type and range (a dialog field or a lil-gui
// slider can hand over strings or slightly out-of-range numbers).
function coerce(key, value) {
  const spec = schema[key];
  if (!spec) throw new Error(`unknown setting: ${key}`);
  if (spec.type === 'boolean') return !!value;
  if (spec.type === 'choice') return spec.options.includes(value) ? value : values[key];
  const n = Number(value);
  if (!Number.isFinite(n)) return values[key];
  return Math.min(spec.max, Math.max(spec.min, n));
}

export const get = (key) => values[key];
export const getSchema = () => schema;
export const getSaved = () => ({ ...saved });
export const getDefault = (key) => schema[key] && schema[key].default;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function set(key, value) {
  const v = coerce(key, value);
  if (values[key] === v && key in saved) return;
  values[key] = v;
  saved[key] = v;
  writeCache();
  notify(key, v);
  unsent[key] = v;
  clearTimeout(timer);
  timer = setTimeout(flush, SAVE_DELAY_MS);
}

// Send unsaved changes now. `keepalive` lets it finish while the page unloads.
export function flush() {
  clearTimeout(timer);
  const changes = unsent;
  if (!Object.keys(changes).length) return Promise.resolve();
  unsent = {};
  return fetch('/api/preferences', {
    method: 'PUT',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ values: changes }),
  })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .catch((e) => {
      console.warn('preferences: save failed; kept locally', String(e));
      unsent = { ...changes, ...unsent };
    });
}

async function request(method, body) {
  const r = await fetch('/api/preferences', {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body && JSON.stringify(body),
  });
  const json = await r.json();
  if (!r.ok) {
    const err = new Error('preferences request failed');
    err.errors = json.errors;
    throw err;
  }
  return json;
}

export async function load() {
  try {
    apply(await request('GET'));
    writeCache();
  } catch (e) {
    console.warn('preferences: server unavailable; using the cached copy', String(e));
  }
  migrateLegacy();
  notify('*');
}

// The two settings that predate #30 lived in their own localStorage keys. Carry
// a value over unless the server already has one saved, then drop the old key.
function migrateLegacy() {
  Object.entries(LEGACY_KEYS).forEach(([legacy, key]) => {
    let raw = null;
    try {
      raw = window.localStorage.getItem(legacy);
      window.localStorage.removeItem(legacy);
    } catch (e) {
      return;
    }
    if (raw != null && !(key in saved) && Number.isFinite(parseFloat(raw))) set(key, parseFloat(raw));
  });
}

// Forget every override (server and cache): back to the defaults file.
export async function reset() {
  clearTimeout(timer);
  unsent = {};
  apply(await request('DELETE'));
  writeCache();
  notify('*');
}

// The overrides as a portable JSON document (backup, or moving machines).
export function exportJson() {
  return JSON.stringify({ app: 'astro_playground', exported_at: new Date().toISOString(), values: saved }, null, 2);
}

// Apply an exported document. Server-validated: rejects unknown or invalid
// settings as a whole (the thrown error carries `errors`).
export async function importJson(doc) {
  const parsed = typeof doc === 'string' ? JSON.parse(doc) : doc;
  if (!parsed || typeof parsed.values !== 'object') throw new Error('not a preferences export (no "values")');
  await flush();
  apply(await request('PUT', { values: parsed.values }));
  writeCache();
  notify('*');
}

// Start from the cached copy (or the defaults) until load() answers.
apply({ saved: readCache().saved });
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => flush());
  // Test seam (dev builds only): the render driver flushes pending saves before
  // closing a page, and specs read values through it.
  if (import.meta.env.DEV) window.__astroPrefs = { get, set, flush, getSaved, getSchema, exportJson };
}
