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
| `lod.json` | Level of detail: each body's tier fits its on-screen size (thumbnail far, 512 px mid, full map plus night lights and normal map near), hysteresis holds at both boundaries, a drop frees the near textures, and the tier cap and segment settings apply live. Terrain relief reaches both views and measurably changes the picture. Both views, the overlay, and leaving a view inside the app (its render loop stops and its textures are freed). |
| `surface.json` | Earth's ocean glint and clouds, in both views. The glint brightens the sea under the Sun and leaves land alone. The clouds follow level of detail at every tier and drift 10°/day east of the ground. They brighten the day side, are moonlit at full moon, and add no light at new moon. The Clouds setting hides them and stops their loading. |
| `relief.json` | Relief from elevation models (#40): the near tier carries the normal map for Mars, the Moon, Pluto and a focused Phobos with the clock running (system view) and Phobos, Tethys and Dione (body view), and Olympus Mons on a Martian morning gets a brighter east flank and a darker west flank with relief up, which a swapped or flipped axis would get wrong. |
| `rings.json` | Saturn's rings: they lie in Saturn's equator (against the IAU pole), the Sun is on their south side by SPICE's 8.66° (2026-12-08), the planet's shadow darkens them and theirs falls on the planet north of the equator (the B ring's dark, the C ring's and Cassini Division's lighter), both going with the `eclipses` setting, the unlit face is darker than the lit one, and the Cassini Division is dark between the B and A rings (the radial map runs the right way). The body view shows the lit face. Uses `probe.ringBrightness`. |
| `eclipses.json` | Eclipses against SPICE at 2026's real ones. Solar (08-12): the scene covers the whole Sun at SPICE's shadow axis (within 1.5° of NASA's greatest eclipse), the penumbra 10° away, nothing far off, and the pixels there go dark. Lunar (03-03): the Moon goes dark and red, black with the glow off. No occluders a day later; Io's shadow on Jupiter; the setting turns it off. |
| `solar-system.json` | The Sun and planets (#4). The Sun is a point light at its true position: Mercury and Neptune, 153° apart, are each lit on their own Sun side, and Earth's subsolar point matches SPICE. Each body has its own falloff (Compressed, True, Showcase; rings included), the Sun is unlit, and its glow is at least 28 px. Every body is drawn at least `min_body_px` in radius (3 px from 30 AU; 0 is true scale), and Focus reaches a true-scale Earth with the near plane in front of it. Every planet's trail spans its real sidereal period (Mercury to Pluto, within 1%) and is whole at load, reaching back as far as the kernels go (Pluto's to 1800). At 10,000× every body keeps streaming, and slowing down reloads a moon's coarse window at moon resolution. |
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
`etOffsetFromNow()`, `utcIn(days)`, `lod(body)`, `clouds(body)`,
`lodMismatches()`, `lodSettle()`, `settle()`,
`lookAtPoint(body, lat, lon, radii)`, `snapshot()`, `meanDiff(a, b)`,
`surfaceBrightness(snapshot, body, lat, lon, half)`,
`faceLon(lon)` (body view: turn a longitude to the camera),
`ringBrightness(snapshot, body, radiusKm, azDeg, half)` (az from the anti-Sun
direction; it projects with the current camera, so read a snapshot before
moving),
`brightness(snapshot, half)`, `channels(snapshot, half)`, `occluders(body)`,
`shadowAxis(utc)`, `sunVisibilityAt(body, lat, lon)`, `lookOffSun(body, deg)`. The surface samplers (`nightLights`,
`reflectedSplit`) hide a cloud layer for the frame they read. It reads the live view through `window.__astro`, a dev-only
test seam (`assets/js/three/lib/test-hook.js`) that holds the view's model,
scene, camera, controls, renderer, gui, THREE and `lod` (the level-of-detail
monitor).
`window.__astroPrefs` (also dev-only, `assets/js/lib/preferences.js`) exposes
the settings store: `get`, `set`, `flush` (awaits pending saves),
`getSaved`, `getSchema`, `exportJson`.

Rules of thumb:

- **No fixed waits.** Wait on a condition: `waitFor`, or `probe.settle()`
  after a camera move (Focus dolly done, camera still, level of detail
  settled). `look`, `lookAtPoint`, the pixel probes and every `shot` already
  settle. A fixed `wait` passes on a fast machine and flakes on a slow one.
- **Pin any date.** `probe.pin` jumps the loaded 40-day window if it has to,
  and throws if the clock or any buffer can't cover the instant.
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
