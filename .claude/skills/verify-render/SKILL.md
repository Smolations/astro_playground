---
name: verify-render
description: >-
  Verify AstroPlayground actually renders by driving the running SPA headlessly
  (screenshots + console-error capture) and reading the images back. Use whenever
  a change touches the WebGL/three.js or React render path — BarycenterModel,
  SpheroidModel, Orbit, Spheroid, lighting, camera/controls, tilt/spin, the
  lil-gui panel, or the global time control — and you need to SEE it work, not
  just typecheck. Also covers SPICE data spot-checks (trajectory / orientation /
  state vectors) and resolving DB ids. Triggers: "screenshot the app", "does this
  render", "verify the system/body view", "check the orbit / tilt / lighting /
  focus / phase", "did I break the barycenter view".
---

# Verify a render (headless Playwright)

The SPA is client-only WebGL (three.js can't render server-side), so the only way
to know a render change works is to **drive the real page and look**. This skill
packages the container recipe as a parameterized driver plus data spot-checks.

## 0. Preconditions

The Docker stack must be up (the driver joins its network to reach `assets:5173`):

```bash
docker compose ps            # db, app, assets should be "running"
docker compose up -d         # if not
```

Everything below is read-only against the running app — no rebuilds, no seeds.

## 1. Screenshot a route (the common case)

**First check whether the suite already covers it.** `scripts/test.sh --dry-run`
shows which e2e threads and review sets a change selects, and
`scripts/test.sh review:<set>` produces a fixed shot set with checklists (see
`review/README.md`). Use an ad-hoc spec for anything else, and if the check is
worth repeating, add it to `e2e/` (an assertion) or `review/` (a shot plus a
checklist) instead of leaving it in scratch.

The driver is `scripts/render/` (shared with the suites). Write a spec, run it,
then Read the PNGs it saves. Put ad-hoc specs and output in your scratchpad dir.

```bash
SCRATCH="<your scratchpad>/render"; mkdir -p "$SCRATCH"
cat > "$SCRATCH/steps.json" <<'JSON'
[ { "goto": "@Earth Barycenter" },
  { "waitFor": "probe.ready('system')", "timeout": 60000 },
  { "eval": "probe.pin('2026-01-01T00:00:00')" },
  { "shot": "earthmoon" } ]
JSON
scripts/render/run.sh "$SCRATCH/steps.json" "$SCRATCH/shots"
```

Then **Read** `$SCRATCH/shots/earthmoon.png`. The first run installs `playwright`
into a cached dir (~15s); later runs are fast.

### Step vocabulary (`scripts/render/shot.js`)

One action key per step, executed in order. The full reference is the header
of `shot.js`.

| Step | Effect |
|---|---|
| `{"goto":"/barycenters/4"}` or `{"goto":"@Luna"}` | navigate. `@Name` resolves a home-page link by body or system name. |
| `{"waitFor":"probe.ready('system')","timeout":60000}` | poll until truthy. **Prefer this over a fixed `wait`.** |
| `{"wait":1500}` | sleep ms. **Avoid in committed specs**: after a camera move use `{"eval":"probe.settle()"}` (Focus dolly done, camera still, level of detail settled); every `shot` settles by itself. |
| `{"shot":"name","clip":[x,y,w,h],"check":[...]}` | screenshot to `<out>/name.png`. `check` makes it a review shot (contact sheet + report). |
| `{"gui":"Focus body"}` | click a lil-gui **button** by its exact label |
| `{"select":["Follow","Luna"]}` | pick a lil-gui **dropdown** option (Follow, Brightness) |
| `{"set":["Compression k",0.5]}` | type into a lil-gui number field |
| `{"toggle":"Show markers"}` | toggle a lil-gui **checkbox** by label |
| `{"follow":"Luna"}` | set any `<select>` offering this value |
| `{"slider":["#time_scale_range",5]}` | set a range/number input (React-safe) |
| `{"click":"#settings_button"}` | real click on a CSS selector |
| `{"upload":["#settings_import_file",{"name":"a.json","json":{...}}]}` | give a file input a JSON file |
| `{"download":"#settings_export"}` | click and capture the download; its text lands in `window.__lastDownload` |
| `{"drag":[500,400,800,400]}` | real mouse drag `[x1,y1,x2,y2,steps?]`, which orbits the camera |
| `{"wheel":[500,400,-5000]}` | mouse wheel at a point `[x,y,deltaY]`. Negative zooms in; a big value stops at the focused body's zoom cap. |
| `{"eval":"probe.light()"}` | evaluate (promises are awaited) and log the value |
| `{"assert":"probe.nonEmpty()","name":"..."}` | evaluate and compare (`equals`, `approx`+`tol`, `min`/`max`, or truthy). It FAILs the run. |
| `{"log":"msg"}` | echo a marker into the run log |

`run.sh <spec.json|dir> <out-dir> [viewport] [base-url]`. A spec is an array of
steps or `{viewport, steps}`; a directory runs every spec in a fresh context.
The viewport defaults to `1000x800`; the network is auto-discovered
(`AP_NETWORK` overrides it). Exit codes: **0 clean, 1 = a failed assertion or
page error**, 2 = the driver crashed.

### Measuring the scene: `probe.*`

In dev builds the live view publishes `window.__astro` (`{view, model, scene,
camera, controls, renderer, gui, THREE}`), and `scripts/render/page-helpers.js`
wraps it as `probe`:

- `probe.ready(view)`: the view is mounted.
- `probe.pin(utc)`: pause the system view's clock at an instant inside the
  loaded window (the default window starts 2026-01-01).
- `probe.pinSpin(rad)`: the body view's spin.
- `probe.look(body, from, radii)`: follow `body` and view it from `'sun'`,
  `'antisun'` or another body (e.g. the Moon as seen from Earth).
- `probe.subsolarError(utc)`: rendered vs SPICE subsolar point on Earth, in degrees.
- `probe.subPointError(utc, 'Luna', '301', 'IAU_MOON', 'Earth', '399')`: the
  Moon's sub-Earth point, rendered vs SPICE.
- `probe.light()`: `{au, sun, ambient, mode}`.
- `probe.framing()`: camera distance, off-target and zoom cap, in body radii.
- `probe.trail(name)`: `{points, maxStep}`.
- `probe.nightLights()`: the day/night lights gate, measured from pixels.
- `probe.reflectedVsSpice(utc, body, id, srcId)` and `probe.reflectedSplit(body)`:
  moonlight and earthshine phase and direction vs SPICE, and which hemisphere
  they light.
- `probe.nonEmpty()`, `probe.bodiesOk()`, `probe.etOf(utc)`,
  `probe.etOffsetFromNow()`, `probe.utcIn(days)`.

### Reading results

- **Read** each PNG and describe what you see vs. what the change intended.
- Ignore `defaultProps` / `findDOMNode` console noise — it's benign semantic-ui-react
  deprecation spam and the driver already filters it. A real regression shows as a
  `PAGEERROR:` line or a visibly broken/blank scene.
- Bodies in a system view are **tiny at true proportion** — an "empty" overview is
  usually correct, not a bug. Use `follow` + `Focus body`, or `toggle Show markers`,
  to actually see a small body.

## 2. Resolve DB ids (routes use the DB id, not the NAIF id)

Barycenter DB ids: Solar System 1, Mercury 2, Venus 3, Earth 4, Mars 5,
Jupiter 6, Saturn 7, Uranus 8, Neptune 9, Pluto 10. Routes:
`/barycenters/:id` (system view), `/planets|satellites|stars|dwarf_planets/:id`
(single body). Look up a body's id / name / spice_id:

```bash
curl -s "http://localhost:4000/api/objects?type=satellite" \
  | python3 -c "import sys,json; [print(o['id'],o['name'],o.get('spice_id')) for o in json.load(sys.stdin)['data']]"
curl -s "http://localhost:4000/api/objects/7/orbiting" \
  | python3 -c "import sys,json; [print((o.get('orbiting') or o)['name']) for o in json.load(sys.stdin)['data']]"
```

The `follow`/GUI labels match the body **name** (e.g. `Luna`, `Enceladus`),
which the Follow dropdown is built from.

## 3. Spot-check the SPICE data (not just the pixels)

When a render looks wrong, confirm whether the **data** is right before chasing a
rendering bug. Directly in the app container:

```bash
docker compose exec app python3 -c "import spiceypy as s; \
  s.furnsh('priv/kernels/meta_kernels/meta_kernel.tm'); \
  print(s.spkezr('301', s.str2et('2026-01-01'), 'ECLIPJ2000','NONE','3'))"
```

Or via the API (JSON): orientation `GET /api/objects/:id/orientation` (pole +
`rotation_deg_per_day`); a state vector `POST /api/get_state`
`{date,target,observer,frame}`; a path `POST /api/trajectory`
`{observer,target,start,stop,steps,frame,close}`. The Sun is NAIF `10`; use a
barycenter `spice_id` as `observer` for physically-correct geometry.

## Gotchas

- **Network name** is the compose project (`astro_playground_default`); `run.sh`
  auto-discovers it, but a renamed checkout may need `AP_NETWORK=...`.
- **Playwright version is pinned to `v1.48.0`** to match the image tag — bump both
  together or browser/lib mismatch.
- GUI labels are matched **exactly** (`Focus body`, `Now`, `Show markers`,
  `Show ellipse guide`, `Animate?`, `Reset view`). If a click logs `NOT FOUND`,
  re-check the label text in `BarycenterModel.configureGUI` / `SpheroidModel`.
- To crop a shot (e.g. just the time-scale control), pass `clip:[x,y,w,h]`.
- **Evaluate lighting about two perpendicular axes.** Both views use camera up
  = ecliptic north (+Z), so OrbitControls orbits about +Z. **Horizontal** drags
  sweep east–west around the body: from the sunward default, ±90° puts the
  terminator roughly vertical (dawn on one side, dusk on the other), and 180° is
  full night. **Vertical** drags tilt north–south: the poles and seasonal polar
  day or night. Check both, because a single-axis sweep hides phase and alignment
  bugs. Rotation is `2π·d / viewport height`, so 200px ≈ 45° at 1600px tall.
  Eight 200px horizontal drags make a full 360° east–west series. Lower the
  camera toward the ecliptic first (a vertical drag of about −100px) so the
  terminator reads edge-on.
- **Pin the clock for a known time of day.** The clock runs at about 0.46
  days per wall-second until paused, so "right after load" is never a fixed
  epoch. Use `{"eval":"probe.pin('2026-01-01T00:00:00')"}`; it pauses the clock
  and updates the GUI. At that instant the subsolar point is about 179°W, 23°S.
  One quarter-turn east–west then shows dusk at about 90°W, with a terminator
  through North America, and the other shows dawn over India and China. Both
  are easy to eyeball (`review/daynight.json` is exactly this sweep).
- **Check the rotational phase numerically, not just by eye.**
  `probe.subsolarError(utc)` and `probe.subPointError(...)` compare the
  rendered mesh orientation with SPICE (`get_state` in the body's IAU frame).
  They agree to about 0.1°, and `e2e/physics.json` asserts 0.5°.
- **Body-filling close-ups:** use a large square viewport (`1600x1600`), `Focus
  body`, then a big `wheel` zoom-in to hit the zoom cap (3 body radii from centre
  ≈ half the view height at fov 70), and `clip` a centred square to cut the UI.
