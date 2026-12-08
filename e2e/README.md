# Tier 1: steel-thread e2e

Deterministic pass/fail checks of the running SPA, driven headlessly by
`scripts/render/shot.js` (Playwright + software WebGL). Each `*.json` file here
is a **thread**, run in a fresh browser context. A run fails on any failed
`assert`, any `waitFor` timeout, or any real page error.

```bash
scripts/test.sh e2e              # every thread
scripts/test.sh e2e:physics      # one thread
scripts/render/run.sh e2e/physics.json tmp/e2e-dev   # straight through the driver
```

Needs the stack up (`docker compose up -d`). Failure screenshots land in the
run's output dir (`tmp/e2e/<stamp>/FAIL-*.png`).

| Thread | What it proves |
|---|---|
| `smoke.json` | Every system and body linked from the home page (`/api/home_manifest`) loads with no page error, draws something, and has finite body sizes and positions. |
| `physics.json` | With the clock pinned, Earth's rendered subsolar point and the Moon's sub-Earth point (near side, libration included) match SPICE to 0.5°. They usually agree to under 0.1°. |
| `lighting.json` | Each brightness mode sets the expected Sun and ambient intensity for a known distance (1/r², (1/r²)^k, 1 AU). Also covers the Received readout, and k persisting from the system view to the body view. |
| `moonlight.json` | Moonlight on Earth and earthshine on the Moon at 2026 full, quarter and new moons. The phase matches the Lambert phase of SPICE's geometry, the direction matches SPICE to 0.5°, a quarter is about 1/π of full, and pixels show only the night hemisphere facing the source is lit. |
| `preferences.json` | The Settings dialog lists every setting in the defaults file's order. Its changes reach the scene, the time slider and the lil-gui panel at once, and they're saved on the server: a reload with an empty localStorage restores them. Also covers export, reset, all-or-nothing import, and migrating the pre-#30 localStorage keys. |
| `lod.json` | Level of detail: each body's tier fits its on-screen size (thumbnail far, 512 px mid, full map plus night lights and normal map near), hysteresis holds at both boundaries, a drop frees the near textures, and the tier cap and segment settings apply live. Both views, the overlay, and leaving a view inside the app (its render loop stops and its textures are freed). |
| `controls.json` | Focus frames at 4.5 radii and the zoom cap stops at 3. Now moves the clock to the real time, with correct lighting and a trail that doesn't cut a chord across the jump. The night-lights factor is 0 in daylight and 1 at night, measured from pixels. |

The API contract is covered by the backend suite (#33), not here.

Saved settings (#30) live in the dev database, which the driver shares with
you. It snapshots them before a run, resets to the defaults before every
spec, and restores your snapshot afterwards, even after a failure, so specs
start from known values and your tuning survives.

## Writing a thread

A spec is `{ "about": "...", "viewport": "WxH", "steps": [...] }`. The step
vocabulary (`goto`, `waitFor`, `assert`, `select`, `set`, `gui`, `drag`,
`manifestRoutes` and so on) is documented at the top of
`scripts/render/shot.js`.

Assertions evaluate JavaScript in the page and compare the result with
`equals`, `approx`/`tol`, `min`/`max`, or truthiness:

```json
{ "name": "Earth subsolar point matches SPICE",
  "assert": "probe.subsolarError('2026-01-15T06:00:00')", "max": 0.5 }
```

`probe.*` (`scripts/render/page-helpers.js`) does the measuring: `pin(utc)`,
`pinSpin(rad)`, `look(body, from)`, `subsolarError`, `subPointError`, `light()`,
`framing()`, `trail(name)`, `nightLights()`, `reflectedVsSpice`, `reflectedSplit`, `nonEmpty()`, `bodiesOk()`, `etOf(utc)`,
`etOffsetFromNow()`, `utcIn(days)`, `lod(body)`, `lodMismatches()`,
`lodSettle()`. It reads the live view through `window.__astro`, a dev-only
test seam (`assets/js/three/lib/test-hook.js`) that holds the view's model,
scene, camera, controls, renderer, gui, THREE and `lod` (the level-of-detail
monitor).
`window.__astroPrefs` (also dev-only, `assets/js/lib/preferences.js`) exposes
the settings store: `get`, `set`, `flush` (awaits pending saves),
`getSaved`, `getSchema`, `exportJson`.

Rules of thumb:

- **Let level of detail settle** after moving the camera (`probe.lodSettle()`;
  `look` and the pixel probes already do). A body that just grew on screen is
  still on its lower tier until the next one loads.
- **Pin the clock** (`probe.pin`) and the spin (`probe.pinSpin`). The app animates, so
  anything unpinned is a different frame every run.
- **Assert numbers, not pixels.** Measure the scene state, or read back pixels
  only where the rendered output itself is the claim (the night-lights gate).
- **Compare with an independent truth** where one exists (SPICE through
  `/api/get_state`, a closed-form 1/r²), not with the app's own constants.
- **Make sure a new assertion can fail.** Break the code on purpose, watch the
  assertion fail, then restore. A check that passes vacuously (an empty trail,
  say) proves nothing.
- Start each thread with `waitFor` on `probe.ready('system' | 'body')` rather
  than a fixed `wait`.
- New features add a thread or assertions here where they can be checked
  automatically, and review shots (`review/`) for what only eyes can judge.
