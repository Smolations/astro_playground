// Headless render driver for AstroPlayground: screenshots, assertions, review sets.
//
// Runs INSIDE the mcr.microsoft.com/playwright image (which ships browsers but
// not the `playwright` npm package), joined to the compose network so it can
// reach http://assets:5173. Drives chromium with swiftshader (software WebGL,
// no GPU needed). See run.sh for how it's launched.
//
// Input: /specs, a spec file or a directory of them (run in name order). A
// spec is either an array of steps or { viewport, tags, steps }. Each file
// gets a fresh browser context (clean localStorage) and page, with
// page-helpers.js injected as `window.probe`.
//
// Saved settings (/api/preferences, #30) live in the dev database, which the
// driver shares with whoever is using the app. So the driver snapshots them
// first, starts every spec from the defaults, and puts the snapshot back at the
// end, even if a spec fails or the driver crashes.
//
// Steps (executed in order; one action key per step):
//   { "goto":  "/barycenters/4" }             navigate (waits for DOM); "@Earth" or
//                                              "@Jupiter Barycenter" resolves a home-page link by name
//   { "wait":  9000 }                          sleep ms
//   { "waitFor": "probe.ready('system')", "timeout": 30000 }
//                                              poll until truthy; on timeout, FAIL
//                                              and skip the rest of this sequence
//   { "shot":  "name", "clip":[x,y,w,h], "check":[...], "tags":[...] }
//                                              screenshot -> <out>/name.png, after
//                                              probe.settle(); `check` is the review
//                                              checklist for the shot
//   { "gui":   "Focus body" }                  click a lil-gui button by label
//   { "select":["Brightness","True"] }         pick a lil-gui dropdown option by label
//   { "set":   ["Compression k", 0.5] }        type into a lil-gui number/text field
//   { "follow":"Luna" }                        set any <select> offering this value
//   { "toggle":"Show markers" }                toggle a lil-gui checkbox by label
//   { "slider":["#time_scale_range", 5] }      set a range/number input (React-safe)
//   { "click": "#settings_button" }            real click on a CSS selector
//   { "upload":["#file_input", {"name":"a.json","json":{...}}] }
//                                              give a file input a file (JSON content)
//   { "download": "#settings_export" }         click; the downloaded text is put in
//                                              `window.__lastDownload` for asserts
//   { "drag":  [x1,y1,x2,y2,steps?] }          real mouse drag (orbits the camera)
//   { "wheel": [x,y,deltaY] }                  mouse wheel (negative zooms in)
//   { "eval":  "document.title" }              evaluate (awaits promises), log result
//   { "assert":"probe.nonEmpty()", "name":"...", ... }
//        evaluate, then compare: "equals": v | "approx": v, "tol": t |
//        "min": a and/or "max": b | none (must be truthy). A FAIL saves a
//        screenshot and the run continues.
//   { "manifestRoutes": ["systems","bodies"], "steps": [...] }
//        for every renderable link on the home page (GET /api/home_manifest),
//        goto it and run the nested steps
//   { "log":   "message" }                     echo a message
//
// Output: <out>/*.png, plus index.html (contact sheet) and report.md when any
// shot has a `check` list.
// Env: BASE_URL (default http://assets:5173), VIEWPORT (default "1000x800"),
// CPU_THROTTLE (e.g. 4: run the page that many times slower, to shake out
// timing-dependent specs; also passed through by run.sh and test.sh).
// Exit code: 0 = clean, 1 = failed assertion(s) or page error(s), 2 = driver crash.

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const contactSheet = require('./contact-sheet');

const BASE_URL = process.env.BASE_URL || 'http://assets:5173';
const DEFAULT_VIEWPORT = process.env.VIEWPORT || '1000x800';
const OUT = '/out';
const HELPERS = fs.readFileSync(path.join(__dirname, 'page-helpers.js'), 'utf8');

class Abort extends Error {}

function readSpecs(p) {
  const files = fs.statSync(p).isDirectory()
    ? fs.readdirSync(p).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(p, f))
    : [p];
  return files.map((file) => {
    const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const name = process.env.SPEC_NAME || path.basename(file, '.json');
    return Array.isArray(spec) ? { name, steps: spec } : { name, ...spec };
  });
}

// --- page interaction helpers (validated against lil-gui + React controls) ---

const clickGui = (page, label) =>
  page.evaluate((l) => {
    const c = [...document.querySelectorAll('.lil-gui .controller')].find(
      (el) => el.querySelector('.name') && el.querySelector('.name').textContent === l
    );
    if (!c) return 'NOT FOUND: ' + l;
    (c.querySelector('button') || c.querySelector('.widget') || c).click();
    return 'clicked';
  }, label);

// lil-gui dropdowns read the selected index on 'change'.
const selectGui = (page, label, option) =>
  page.evaluate(
    ([l, o]) => {
      const c = [...document.querySelectorAll('.lil-gui .controller')].find(
        (el) => el.querySelector('.name') && el.querySelector('.name').textContent === l
      );
      if (!c) return 'NOT FOUND: ' + l;
      const sel = c.querySelector('select');
      if (!sel) return 'NO DROPDOWN: ' + l;
      const i = [...sel.options].findIndex((opt) => opt.textContent === String(o));
      if (i < 0) return 'NO OPTION: ' + o;
      sel.selectedIndex = i;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return 'selected';
    },
    [label, option]
  );

// lil-gui number/text fields commit on 'input' and finish on 'change'/'blur'.
const setGui = (page, label, value) =>
  page.evaluate(
    ([l, v]) => {
      const c = [...document.querySelectorAll('.lil-gui .controller')].find(
        (el) => el.querySelector('.name') && el.querySelector('.name').textContent === l
      );
      if (!c) return 'NOT FOUND: ' + l;
      const input = c.querySelector('input:not([type=checkbox])');
      if (!input) return 'NO INPUT: ' + l;
      if (input.disabled) return 'DISABLED: ' + l;
      input.value = String(v);
      ['input', 'change', 'blur'].forEach((t) => input.dispatchEvent(new Event(t, { bubbles: true })));
      return 'set';
    },
    [label, value]
  );

const setFollow = (page, value) =>
  page.evaluate((v) => {
    const sel = [...document.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === v || o.textContent === v)
    );
    if (!sel) return 'NO OPTION: ' + v;
    sel.selectedIndex = [...sel.options].findIndex((o) => o.value === v || o.textContent === v);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return 'set';
  }, value);

const toggleCheckbox = (page, label) =>
  page.evaluate((l) => {
    const c = [...document.querySelectorAll('.lil-gui .controller')].find(
      (el) => el.querySelector('.name') && el.querySelector('.name').textContent === l
    );
    if (!c) return 'NOT FOUND: ' + l;
    const cb = c.querySelector('input[type=checkbox]');
    if (!cb) return 'NO CHECKBOX: ' + l;
    cb.click();
    return 'toggled';
  }, label);

// React controls track their own value, so a plain `el.value = x` is ignored.
// Use the prototype's native setter (what a real drag/keypress does) so the
// framework's onChange fires.
const setSlider = (page, selector, value) =>
  page.evaluate(
    ([sel, val]) => {
      const el = document.querySelector(sel);
      if (!el) return 'NOT FOUND: ' + sel;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      // A log-scale slider (LogRange) holds log10(value); take the plain value.
      setter.call(el, String(el.dataset.scale === 'log' ? Math.log10(val) : val));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return 'set';
    },
    [selector, value]
  );

// --- assertions ---

function compare(step, value) {
  if ('equals' in step) {
    return { ok: JSON.stringify(value) === JSON.stringify(step.equals), want: `== ${JSON.stringify(step.equals)}` };
  }
  if ('approx' in step) {
    const tol = step.tol ?? 1e-6;
    return { ok: typeof value === 'number' && Math.abs(value - step.approx) <= tol, want: `${step.approx} ± ${tol}` };
  }
  if ('min' in step || 'max' in step) {
    const lo = step.min ?? -Infinity;
    const hi = step.max ?? Infinity;
    return { ok: typeof value === 'number' && value >= lo && value <= hi, want: `in [${lo}, ${hi}]` };
  }
  return { ok: !!value, want: 'truthy' };
}

const fmt = (v) => (typeof v === 'number' ? Number(v.toPrecision(6)) : JSON.stringify(v));

// --- runner ---

const results = { passed: 0, failed: 0, pageErrors: 0, shots: [] };

async function manifestRoutes(page, kinds) {
  const res = await page.request.get(BASE_URL + '/api/home_manifest');
  const m = await res.json();
  const routes = [];
  for (const s of m.systems) {
    if (kinds.includes('systems') && s.status !== 'empty') routes.push(s.barycenter.route);
    if (kinds.includes('bodies')) s.bodies.forEach((b) => routes.push(b.route));
  }
  if (kinds.includes('bodies')) (m.ungrouped || []).forEach((b) => routes.push(b.route));
  return [...new Set(routes)];
}

// "@Earth" or "@Earth Barycenter": the route the home page links for that
// name, so specs don't hard-code DB ids.
async function routeByName(page, name) {
  const m = await (await page.request.get(BASE_URL + '/api/home_manifest')).json();
  for (const s of m.systems) {
    if (s.barycenter.name === name) return s.barycenter.route;
    const b = s.bodies.find((x) => x.name === name);
    if (b) return b.route;
  }
  const u = (m.ungrouped || []).find((x) => x.name === name);
  if (u) return u.route;
  throw new Error(`no home-page link named ${name}`);
}

async function runSteps(page, spec, steps, ctx) {
  for (const step of steps) {
    if (step.goto != null) {
      const route = step.goto.startsWith('@') ? await routeByName(page, step.goto.slice(1)) : step.goto;
      ctx.route = route;
      await page.goto(BASE_URL + route, { waitUntil: 'domcontentloaded' });
      console.log('goto', step.goto === route ? route : `${step.goto} -> ${route}`);
    } else if (step.wait != null) {
      await page.waitForTimeout(step.wait);
    } else if (step.waitFor != null) {
      try {
        await page.waitForFunction(step.waitFor, null, { timeout: step.timeout || 30000, polling: 200 });
      } catch (e) {
        results.failed++;
        console.log(`FAIL [${spec.name}${ctx.route ? ' ' + ctx.route : ''}] waitFor ${step.waitFor}: timed out`);
        await failShot(page, spec, ctx);
        throw new Abort();
      }
    } else if (step.shot != null) {
      // Never shoot mid-motion or before level of detail catches up.
      const unsettled = await page
        .evaluate(() => (window.__astro && window.probe ? window.probe.settle().then(() => null) : null))
        .catch((e) => e.message.split('\n')[0]);
      if (unsettled) console.log(`WARN [${spec.name}] shot ${step.shot}: ${unsettled}`);
      const file = step.shot + '.png';
      const opts = { path: path.join(OUT, file) };
      if (step.clip) {
        const [x, y, w, h] = step.clip;
        opts.clip = { x, y, width: w, height: h };
      }
      await page.screenshot(opts);
      results.shots.push({ spec: spec.name, name: step.shot, file, check: step.check || [], tags: step.tags || spec.tags || [] });
      console.log('shot', step.shot);
    } else if (step.gui != null) {
      console.log('gui', JSON.stringify(step.gui), '->', await clickGui(page, step.gui));
    } else if (step.select != null) {
      console.log('select', JSON.stringify(step.select), '->', await selectGui(page, ...step.select));
    } else if (step.set != null) {
      console.log('set', JSON.stringify(step.set), '->', await setGui(page, ...step.set));
    } else if (step.follow != null) {
      console.log('follow', JSON.stringify(step.follow), '->', await setFollow(page, step.follow));
    } else if (step.toggle != null) {
      console.log('toggle', JSON.stringify(step.toggle), '->', await toggleCheckbox(page, step.toggle));
    } else if (step.slider != null) {
      const [s, v] = step.slider;
      console.log('slider', s, v, '->', await setSlider(page, s, v));
    } else if (step.click != null) {
      await page.click(step.click, { timeout: step.timeout || 5000 });
      console.log('click', step.click);
    } else if (step.upload != null) {
      const [sel, file] = step.upload;
      const buffer = Buffer.from(file.json !== undefined ? JSON.stringify(file.json) : file.text || '');
      await page.setInputFiles(sel, { name: file.name || 'upload.json', mimeType: 'application/json', buffer });
      console.log('upload', sel, file.name || 'upload.json');
    } else if (step.download != null) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.click(step.download)]);
      const file = path.join(OUT, download.suggestedFilename());
      await download.saveAs(file);
      const text = fs.readFileSync(file, 'utf8');
      await page.evaluate((t) => (window.__lastDownload = t), text);
      console.log('download', step.download, '->', download.suggestedFilename());
    } else if (step.drag != null) {
      const [x1, y1, x2, y2, n = 20] = step.drag;
      await page.mouse.move(x1, y1);
      await page.mouse.down();
      await page.mouse.move(x2, y2, { steps: n });
      await page.mouse.up();
      console.log('drag', JSON.stringify(step.drag));
    } else if (step.wheel != null) {
      const [wx, wy, dy] = step.wheel;
      await page.mouse.move(wx, wy);
      await page.mouse.wheel(0, dy);
      console.log('wheel', JSON.stringify(step.wheel));
    } else if (step.eval != null) {
      console.log('eval', step.eval, '=>', JSON.stringify(await page.evaluate(step.eval)));
    } else if (step.assert != null) {
      const label = `[${spec.name}${ctx.route ? ' ' + ctx.route : ''}] ${step.name || step.assert}`;
      let value;
      let outcome;
      try {
        value = await page.evaluate(step.assert);
        outcome = compare(step, value);
      } catch (e) {
        outcome = { ok: false, want: 'no exception', err: e.message.split('\n')[0] };
      }
      if (outcome.ok) {
        results.passed++;
        console.log(`PASS ${label} (${fmt(value)})`);
      } else {
        results.failed++;
        console.log(`FAIL ${label}: got ${outcome.err || fmt(value)}, want ${outcome.want}`);
        await failShot(page, spec, ctx);
      }
    } else if (step.manifestRoutes != null) {
      const routes = await manifestRoutes(page, step.manifestRoutes);
      console.log(`manifestRoutes: ${routes.length} routes`);
      for (const route of routes) {
        try {
          await runSteps(page, spec, [{ goto: route }, ...step.steps], ctx);
        } catch (e) {
          if (!(e instanceof Abort)) throw e;
        }
      }
    } else if (step.log != null) {
      console.log(step.log);
    } else {
      console.log('UNKNOWN STEP', JSON.stringify(step));
    }
  }
}

async function failShot(page, spec, ctx) {
  results.failShots = (results.failShots || 0) + 1;
  const where = ctx.route ? '-' + ctx.route.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') : '';
  const file = `FAIL-${results.failShots}-${spec.name}${where}.png`;
  await page.screenshot({ path: path.join(OUT, file) }).catch(() => {});
  console.log(`  screenshot: ${file}`);
}

async function runSpec(browser, spec) {
  const [vw, vh] = (spec.viewport || DEFAULT_VIEWPORT).split('x').map(Number);
  const context = await browser.newContext({ viewport: { width: vw, height: vh } });
  await context.addInitScript(HELPERS);
  const page = await context.newPage();
  const ctx = {};
  if (Number(process.env.CPU_THROTTLE) > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU_THROTTLE) });
  }

  page.on('pageerror', (e) => {
    results.pageErrors++;
    console.log(`PAGEERROR [${spec.name}${ctx.route ? ' ' + ctx.route : ''}]:`, e.message);
  });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // Benign semantic-ui-react deprecation noise (see CLAUDE.md).
    if (/defaultProps|findDOMNode/.test(t)) return;
    // Resource failures are logged with their URL by 'response' below.
    if (/^Failed to load resource/.test(t)) return;
    console.log(`CONSOLE.ERROR [${spec.name}${ctx.route ? ' ' + ctx.route : ''}]:`, t);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(`HTTP ${r.status()} [${spec.name}${ctx.route ? ' ' + ctx.route : ''}]: ${r.url()}`);
  });

  console.log(`=== ${spec.name}`);
  await prefs('DELETE');
  try {
    await runSteps(page, spec, spec.steps, ctx);
  } catch (e) {
    if (!(e instanceof Abort)) throw e;
  }
  // Send any debounced save now, so it can't land after the next spec's reset.
  await page.evaluate(() => window.__astroPrefs && window.__astroPrefs.flush()).catch(() => {});
  await context.close();
}

// --- saved settings: snapshot, reset per spec, restore ---

async function prefs(method, values) {
  const res = await fetch(BASE_URL + '/api/preferences', {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: values && JSON.stringify({ values }),
  });
  if (!res.ok) throw new Error(`${method} /api/preferences: HTTP ${res.status}`);
  return res.json();
}

async function restorePrefs(saved) {
  await prefs('DELETE');
  if (Object.keys(saved).length) await prefs('PUT', saved);
}

(async () => {
  const specs = readSpecs('/specs');
  const { saved } = await prefs('GET');
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--no-sandbox'] });
  try {
    for (const spec of specs) await runSpec(browser, spec);
  } finally {
    await browser.close().catch(() => {});
    await restorePrefs(saved);
  }

  if (results.shots.some((s) => s.check.length)) {
    contactSheet(results.shots, OUT);
    console.log('contact sheet: index.html, checklist: report.md');
  }

  const bad = results.failed + results.pageErrors;
  const asserted = results.passed + results.failed;
  console.log(
    `DONE: ${asserted ? `${results.passed}/${asserted} assertions passed` : 'no assertions'}` +
      `, ${results.pageErrors} page error(s)`
  );
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error('DRIVER CRASH:', e);
  process.exit(2);
});
