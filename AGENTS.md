# AGENTS.md

Guidance for working in this repo. The root `README.md` is the original 2018
write-up and is **out of date** (telnet/HORIZONS, local `mix phx.server`, Kepler
orbital elements). This file reflects the project as it actually is today.

## What this is

AstroPlayground — a solar-system visualizer. A **Phoenix/Elixir JSON API** feeds
a **React SPA** that renders bodies and their orbital motion in WebGL (three.js).
Orbits and body orientation come from **real NAIF SPICE ephemerides** (not
Kepler elements), computed via `spiceypy`.

Dormant 2018 → revived starting 2026-07. The revival is tracked as an arc of
"directions"; see **Roadmap** below.

**How it got here.** The 2018 work stalled on turning SPICE state vectors into
rendered orbital motion: the `change-schemas-for-naif-alignment` branch rebuilt
the data model and static bodies on SPICE but never re-attached motion. The
revival went tag → consolidate → upgrade → motion and was squash-merged into
`main`. Local refs (not pushed) keep the rest: tag `archive/kepler-stack` (the
2018 Kepler-element stack, whose solver is the candidate no-kernel fallback),
tag `archive/spice-static` (that branch's tip) and branch `consolidation` (the
revival commit by commit). Choices made then: the whole stack in Docker, a
client-only SPA (no SSR, see below), and Vite rather than webpack.

## Architecture

Three Docker services (`docker-compose.yml`):

| Service | What | Port |
|---|---|---|
| `db` | Postgres 16 | 5432 |
| `app` | Elixir 1.18 / Phoenix 1.7 / Bandit — the JSON API | 4000 |
| `assets` | node 22 + Vite — the React 18 SPA (dev server, HMR) | 5173 |

**Develop against http://localhost:5173** — Vite proxies `/api` and `/images` to
Phoenix. The SPA is client-only (no SSR — three.js can't render server-side).

Backend has **no host toolchain** — Erlang/Elixir/Python live in the image
(`docker/backend.Dockerfile`). Don't try to run `mix`/`python` on the host.

```
docker compose up                              # bring up db + app + assets
docker compose run --rm app mix ecto.setup     # one-time: create/migrate/SEED (downloads kernels — heavy)
docker compose run --rm app mix ecto.reset     # drop + re-seed
docker compose exec app <cmd>                  # run in the live app container
docker compose run --rm textures --tier 1      # texture tooling (behind "tools" profile)
docker compose run --rm textures --variants    # rebuild the LoD map variants only
docker compose run --rm textures --verify      # committed images match SHA256SUMS?
docker compose run --rm textures --tier 5      # relief: re-derive normal maps from DEMs (~1.3 GB of downloads)
```

`mix ecto.setup` runs `priv/repo/seeds.exs`, which **downloads ~1.8 GB of NAIF
kernels** and inserts bodies/orbits/textures. Run it deliberately.

## SPICE pipeline (the heart of the app)

Elixir shells out to Python (`System.cmd`) which calls `spiceypy` (CSPICE).

- **Elixir side:** `lib/astro_playground/spicey/spicey.ex` — `trajectory`,
  `orientation`, `size_and_shape`. Controllers in
  `lib/astro_playground_web/controllers/spicey_controller.ex`.
- **Python side:** `priv/scripts/*.py` (thin CLI wrappers) →
  `priv/scripts/modules/naif.py` (the real logic). Each invocation `furnsh`es
  the meta-kernel fresh, so **kernel changes take effect without an app restart**.
- **Meta-kernel:** `priv/kernels/meta_kernels/meta_kernel.tm` lists every loaded
  kernel (`KERNELS_TO_LOAD`); `PATH_VALUES` is the relative `priv/kernels`.

Key SPICE calls: `spkezr` (state vectors), `pxform` (body orientation),
`bodvcd`/`bodvrd` (RADII/GM), `str2et`.

**Reference frame is `ECLIPJ2000` (ecliptic), not `J2000` (equatorial).** This
single choice makes orbit inclinations correct relative to the ecliptic with
zero manual Euler rotation — it replaced the 2018 Euler-angle hurdle that stalled
the project. Verified: Mercury 7.00°, Moon 5.16°.

### Orbital motion — how it renders

Real orbits **precess** (they don't close). We don't force loops — we stream:

- **`assets/js/three/models/orbit.js` (the `Orbit` class)** holds a contiguous
  sample buffer, interpolates position with **Catmull-Rom cubic** (`positionAtEt`)
  to avoid polygonal orbits, renders a **rolling trail** with a fading tail (a clock jump such as **Now** is backfilled from the buffer, so it never draws a straight chord), and
  can draw an opt-in **best-fit ellipse guide** (mu-free least-squares fit —
  shows the real path departing the ideal ellipse = perturbations visualized).
- **`assets/js/components/BarycenterModel.jsx`** is the animated system view.
  Each body streams its own contiguous windows (`POST /api/trajectory`,
  `close:false`, `clamp:true`) through an `OrbitStream`
  (`three/lib/orbit-stream.js`, #4) and swaps seamlessly (no teleport). A
  window is sized to the body's osculating period (vis-viva from one state and
  the system's dominant mass): the first reaches **one period into the past**,
  so a trail is a whole orbit at load (Neptune's 165 years), and the API's
  `clamp` trims that to the kernels' coverage (Pluto's reaches 1800). Forward
  windows are at least a period, 40 days, and 30 wall-seconds at the current
  speed; a window far too coarse for the speed (after a fast spell) reloads.
  The clock is held to the shortest buffer. Loads each body independently in
  try/catch so a body with missing data is skipped, not fatal.
- Speed is a **global** constant `ET_PER_WALL_SECOND` (not per-system), times the global `time_scale`
  setting (a **log** slider, 0.1×–10,000×: 1× is a lunar month a minute, the
  top end about 12 years a second, for the outer planets).
- Period estimate = **first local minimum of distance-to-start** with parabolic
  refinement (a fixed-threshold version failed for fast moons; a fallback-to-
  whole-buffer version made trails solid rings).

**Sampling caveat:** fast inner moons alias with coarse time steps. A moon's
window is dense (40 days over `SAMPLES=1000` ≈ 0.04 day/step) + Catmull-Rom.

### Axial tilt & spin (issue #1)

The two views intentionally differ: the **system view is physical**, the
**single-body view is a showcase**.

**System view (`BarycenterModel`)** orients each body from the SPICE
`orientation` endpoint (`pole` + `rotation_deg_per_day`, in ECLIPJ2000). Tilt =
align the mesh's local **+Y** (SphereGeometry's pole) to the true `pole` vector —
without it, poles point +Y (sideways to the +Z ecliptic up), which was the
"bodies look tipped" bug. Spin = rotate about that pole at the real rate;
`rotation_deg_per_day`'s sign carries prograde/retrograde. Compose **tilt ∘
spin** so the spin is about the untilted local +Y before the tilt carries it to
the true axis. The key move: spin is phased off the **same `et` clock as the
orbit**, so a synchronous rotator (Moon 13.18 °/day == its orbital rate, Io,
Titan) keeps one face to its primary for free — no special-casing.

**Rotational phase is real, not just rate (part of #28).** The orientation
response also carries `prime_meridian` and the epoch as `et`. The mesh's base
rotation maps all three body-fixed axes: texture lon 0 = local +X, north = +Y,
90°E = −Z (`bodyFixedQuat`). Spin is measured from that absolute `et`, not
from the window start, so the right longitudes face the Sun: Earth's day/night
lines up with real local time, and the Moon shows its true near side, libration
included. This stays correct across window swaps and "Now" jumps. It was checked
against SPICE subsolar and sub-Earth points to about 0.1°. Before this, every
body's phase was arbitrary (the Sun sat over South America at 00:00 UTC).

The system-view camera's up is +Z (as in the body view), so OrbitControls
orbits about the ecliptic normal: horizontal drags sweep east–west, and vertical
drags tilt north–south.

**Single-body view (`SpheroidModel` → `Spheroid.updatePosition`)** is about
viewing one body in isolation, so it drops physical accuracy for consistent
framing: a **fixed display tilt** (`BODY_DISPLAY_TILT_DEG`, same lean for every
body) and a **uniform baseline spin** (`BODY_SPIN_SECONDS_PER_REV`, same speed
for every body). No SPICE orientation is fetched here. Because the spin isn't
physical time, this view registers no base rate, so the global time control
hides its real→sim hint (the scale is just a spin-speed multiplier here).

### Focus, real Sun lighting & "Now" (issue #10)

The system view can showcase a single body *with real context* — this is why the
standalone body view stays a stylized showcase and the "physical" body view is
just the system view zoomed in. All in `BarycenterModel`:

- **Real Sun lighting.** The Sun (NAIF `10`) is fetched as one extra interpolated
  trajectory (`this.sunOrbit`, reusing the `Orbit` class) and drives a
  `DirectionalLight` aimed from its true direction each frame — so bodies show
  real phases/terminators. Ambient is low (`AMBIENT_INTENSITY`) so the dark side
  reads. Among the planets (observer `'0'`) the Sun is one of the bodies
  instead: see **The Sun and planets** below.
- **Sunlight brightness modes (#28 item 2), both views.** These live in
  `three/lib/sunlight.js`. Sun and ambient intensity scale with the body's or
  system's real distance from the Sun. The **Sunlight** GUI folder sets the mode:
  - **Showcase:** lit as if at 1 AU.
  - **Compressed:** `(1/r²)^k`, with a live **Compression k** slider. k
    defaults to 0.25: Neptune about 0.18×, Mercury about 1.6×.
  - **True:** the literal 1/r²; Neptune at 1/900 is effectively black.

  A **Received** readout always states the literal ratio and AU. Both views offer
  every mode; only the pre-selected one differs (`DEFAULT_MODE`: system =
  Compressed, body = Showcase). k is one shared setting, the `sun_compression`
  preference (see **Settings** below); the mode is not persisted. The system view takes its
  distance from barycenter→Sun each frame, and the body view from one
  Sun-relative sample at mount. The Solar System view applies the mode per
  body (below).
- **Moonlight and earthshine (#28 item 5).** Reflected light acts as a second,
  weak sun from the source body's true position. It lights only the target's
  night-side hemisphere that faces the source, and is scaled by the source's
  **Lambert phase** `(sin α + (π − α) cos α)/π` seen from the target. So
  moonlight on Earth peaks at full moon and vanishes at new moon, and
  earthshine on the Moon does the reverse. It's per-material, in the same
  shader patch as the night lights (`applyBodyLighting`): a three.js light would
  light every mesh, including the source itself. The pairs are in
  `REFLECTED_LIGHT` (by NAIF id); their stylised gains are the
  `moonlight_gain` / `earthshine_gain` preferences, read each frame. Real moonlight is ~1e-6 of
  sunlight, hence the gating to the night side. The gains also follow the
  Sunlight mode. It replaced the flat night-side ambient fudge:
  `NIGHT_AMBIENT_SCALE` is now a 0.03 floor, so a new-moon night is dark.
- **Eclipses (#28 item 3).** `three/lib/eclipses.js`, system view only (it
  needs the real Sun). Analytic, not shadow maps: per pixel, the shader
  measures how much of the Sun's disc each occluder covers (the overlap of two
  discs), so umbra, penumbra and annular eclipses are exact at any scale.
  Each frame the CPU picks, per body, up to 4 occluders whose penumbra cone can
  reach it (usually none) and passes them in view space; a body's cloud layer
  shares its uniforms. Only the Sun's directional light is dimmed (patched
  into three's lighting loop). A deep eclipse counts as night in
  `body-lighting.js` (city lights on in the umbra, the eclipsed Moon at the
  night floor). Earth's atmosphere reddens its umbra: the eclipsed Moon glows
  copper, stylised by the `eclipse_glow` setting (real ≈ 1e-4). `eclipses`
  turns it off. The geometry uses true radii and positions (not the meshes),
  so a future exaggerated scale (#4) won't distort shadows. Verified against
  SPICE at the 2026-08-12 total solar and 2026-03-03 total lunar eclipses.
- **The Sun and planets (#4).** The Solar System barycenter view
  (`three/lib/central-sun.js`). The Sun is a body there, so one directional
  light can't do: it's a **point light at the Sun's true position**, with no
  distance attenuation (three's has a 0.01 floor that would clip Mercury
  under True). Each body's falloff (the brightness mode) scales **its own
  material colour** (body, clouds, rings), which is the same as scaling the
  sunlight and ambient reaching it; night lights are left alone. The Sun is
  unlit (`MeshBasicMaterial`), with a glow at least 28 px across. The
  eclipse and ring patches take the Sun as either a directional or a point
  light. Each body gets its own Sun direction for the day/night patch, and
  the Received readout is the followed body's.
- **Scale (#4).** `three/lib/min-size.js`, every system view. Every body
  keeps its true position and orbit but is drawn at least `min_body_px`
  (default 3) pixels in radius; zoomed in past that, it's true scale, and
  0 is true scale throughout. Lighting, eclipses and orbits use the true
  radii. Uniform exaggeration was rejected: a Sun big enough to keep Earth
  visible swallows Mercury. To reach a true-scale Earth from 30 AU the near
  plane follows the camera (`fitNearPlane`: half the gap to the nearest
  drawn surface, rings included, never beyond the old 0.01), and the zoom
  cap is 3 radii with no fixed floor.
- **Focus body** (GUI button). Dollies the camera to frame the *followed* body at
  a lit 3/4 angle (`FRAME_RADII`, offset off the Sun direction by
  `FOCUS_SUN_AZIMUTH_DEG`), eased over `FOCUS_SECONDS` via `Clock.getDelta` +
  `Vector3.lerp` (`beginFocus`/`stepFocus`). No-op when following the barycenter.
  Complements the Follow dropdown, which only re-centers.
- **Now** (GUI button). `jumpTo(nowUtc())` swaps every orbit + the Sun buffer to
  today's window and resets the clock (`this.et`/`et0`) — positions *and* lighting
  jump to the body's real current state. Reuses the streaming `fetchWindow` path;
  nulls `_followName` so the camera re-anchors to the teleported positions.

## Kernels

- `.bsp`/`.tls`/`.tpc` under `priv/kernels/` are **gitignored and disposable** —
  deleted between work sessions; a clean re-fetch doubles as first-time-setup
  validation. The manifest + downloader is `AstroPlayground.Kernels`
  (`lib/astro_playground/kernels.ex`) — single source of truth for `@files`;
  `seeds.exs` just calls `Kernels.fetch/0`.
- **Preflight**: `Kernels.fetch/0` HEAD-checks every URL first and **aborts before
  downloading** if a *required* kernel (`.bsp`/`.tls`/`.tpc`/`.bpc`) 404s (NAIF
  renames are frequent), printing per-file guidance; optional metadata 404s only
  warn. Run it standalone with **`mix astro.preflight`** (no download, no DB).
  **`mix astro.doctor`** is the on-demand health check (required kernels on disk +
  DB seed counts).
- **Version check**: **`mix astro.kernels.check [year]`** queries NAIF for newer
  same-family kernels and uses each `.cmt` to confirm it still covers the current
  kernel's bodies + epoch (rejects newer-but-narrower ones — the ura116xl-dropped-
  the-majors trap). **`mix astro.kernels.upgrade OLD NEW`** is the opt-in adopt:
  verifies coverage, downloads, swaps refs in `meta_kernel.tm` + the manifest,
  keeps the old file. Never automatic.
- **NAIF renames/supersedes filenames constantly.** The 2018 names (jup310,
  mar097, plu055...) 404. Current: `jup365`, `sat427` (Saturn majors +
  co-orbitals, from `a_old_versions/`), `mar099s`, `plu060`, `nep097` (Triton),
  `nep105` (Nereid), `ura111` (Uranus majors, from `a_old_versions/`),
  `de432s` (planets).
- **Check coverage WITHOUT downloading:** every `foo.bsp` has a `foo.cmt`
  comment file at the same URL. `grep -A15 'Bodies on the File'` lists the
  covered bodies; also check the timespan covers the render epoch. A newer file
  is **not always a superset** — e.g. `ura116xl` dropped the five major moons
  (keeps only minor 716–724), and Saturn's newest `sat45x`/`sat459` hold only the
  planet + provisional irregulars (no majors); the majors live in the older
  `ura111` / `sat427`. (The `.cmt` can mislead here: it lists moons in its
  constants table even when the file has no ephemeris segment for them — confirm
  with `spkobj`/`brief`, not just the comment.)

## API (base `/api`, all JSON)

`GET /objects` (`?type=`, `?spice_name=`), `GET /objects/:id`,
`/objects/:id/size_and_shape` (radii + mu; `radii_measured:false` +
nominal-placeholder fallback when RADII missing; `mu:0` when GM missing),
`/objects/:id/orientation`, `/objects/:id/orbiting`, `/objects/:id/textures`,
`POST /trajectory` (`clamp:true` trims the window to the kernels' coverage
instead of a 422, and says so in `clamped`), `POST /get_state`, `/identify_code/:code`,
`/identify_name/:name`, `GET /home_manifest` (serves the precomputed
`priv/render_manifest.json` — no per-request SPICE work),
`GET|PUT|DELETE /preferences` (saved settings; see below).

**Settings (#30).** `priv/preferences.defaults.json` declares every user
setting: type, default, range, step, label, group and help. The server stores
only the user's overrides (one `preferences` row, `AstroPlayground.Preferences`)
and merges them with the defaults at read time, so changing a default reaches
everyone who hasn't overridden it, and a setting removed from the file is
dropped from the stored row. `GET` returns `{values, saved, schema}`. `PUT
{values}` validates the whole batch (unknown key, wrong type, out of range →
422 with per-key errors; nothing is saved). `DELETE` resets to the defaults.

The SPA bundles the same file (Vite `server.fs.allow`) and reads settings
through `assets/js/lib/preferences.js`: synchronous `get`, `set` (applies at
once, debounced PUT), `subscribe`. localStorage (`astro.prefs`) caches the
saved values so a reload starts from them before the server answers. At boot
the store migrates the pre-#30 keys `astro.timeScale` and
`astro.sunCompression`; a value already saved on the server wins. The
**Settings** dialog (gear, bottom-left, `components/SettingsDialog.jsx`) is
generated from the schema in the file's order, with live sliders, per-setting
undo, Reset, and Export/Import (JSON); each field is a `SettingsField`
(slider for `number`, logarithmic when the entry has `"scale": "log"`, dropdown for `choice`, checkbox for `boolean`). To add a
setting, add it to the defaults file and read it with `get(key)`; no dialog or
API change is needed.

## Level of detail (#30)

`assets/js/three/lib/lod.js`, used by both views, so the body view is just a
closer system view. One metric: a body's on-screen radius in device pixels
(`projectedRadiusPx`, also what the `Locator` markers fade by). It picks a tier:

| Tier | From | Maps | Sphere |
|---|---|---|---|
| far | 0 px | 64 px thumbnail (`images/lod/64/`) | 16 segments |
| mid | 12 px | 512 px (`images/lod/512/`) | 32 |
| near | 96 px | full map + detail maps (night lights, normal map, ocean mask) | 64 |

- **Hysteresis.** A body promotes at a threshold and drops only below 0.8×
  it. 96 px for near is deliberately below 128 px, where a 512 px map runs out
  of texels: the Focus framing (4.5 radii) is about 127 px in an 800 px-tall
  view, and should get full detail.
- **The rule for any change here:** never show a bare white sphere, and when a
  threshold is debatable, promote to the better map sooner while zooming in.
  Keep each threshold below its map's texel limit (now 75%: mid 12 px vs 16,
  near 96 px vs 128), load the opening tier before the first frame, and prefer
  prefetching to a late swap.
- **Loading.** Higher tiers load lazily and swap in place (`BodyLod`, one per
  body). Textures go through a reference-counted cache and are freed on a drop
  (`lod_release_textures`) and when a view unmounts. Unmounting also stops the
  view's render loop; before #30 every visited view kept animating.
- **Opening tier.** The system view opens on far (its overviews are tiny), the
  body view on near (it's framed close). Both load that tier during mount, so
  the first frame is already textured.
- **Night lights.** Earth's night lights are near-tier only. Below it the
  emissive slot holds a black 1×1 texture (`NO_LIGHTS`), so the patched shader
  never changes.
- **Terrain relief.** Normal maps are near-tier only too. Their
  strength is the `relief_strength` setting (0–3, default 1), applied each
  frame in both views. At the closest zoom, 1 is subtle; 2–3 make mountains
  read on a phone. Earth's comes ready-made; Mercury, Venus, the Moon, Mars,
  Phobos, Pluto and Charon have maps **derived from public-domain DEMs** by
  the texture tool (#40, `normals_from_heights` in `tools/textures/fetch.py`):
  area-averaged, physical slopes with cos(lat) spacing, OpenGL convention
  (red east, green north), no-data drawn flat, and a baked exaggeration
  (`strength` in the manifest, TIER5). Phobos reaches near in the system
  view once focused (the near plane follows the camera in, #4).
- **Longitude convention.** Texture centre = lon 0. Many USGS/PDS products
  centre on 180; the manifest marks them `center_lon: 180` and the tool rolls
  them half a map. `tools/textures/test_landmarks.py` checks real landmarks
  (Pluto's heart at 175°E, Valhalla, Xanadu, Olympus Mons...) in the files.
- **Ocean glint (#28 item 4).** Earth's specular map (white = water) rides in
  the roughness slot, near tier only (`three/lib/ocean-glint.js`): a shader
  patch mixes the material's roughness (land, matte) with a smoother water
  value from the `ocean_glint` setting (0–1, default 0.8 ≈ roughness 0.36), so
  the Sun leaves a soft patch on the sea and none on land. Below near the slot
  holds a black 1×1 (`NO_OCEAN`).
- **Clouds (#28 item 4).** `three/lib/cloud-layer.js`: a shell at 1.008× the
  body's radius that borrows the body's current sphere, with the cloud map as
  `alphaMap`. It has its own `BodyLod` ("Earth (clouds)", `mapSlot:
  'alphaMap'`, every tier, so clouds never pop in) driven by the body's px. In
  the system view it shares Earth's day/night uniforms (dark at night, moonlit
  at full moon, hides city lights) and drifts east at
  `CLOUD_DRIFT_DEG_PER_DAY` (10) on the ephemeris clock; in the body view it's
  a child of the body group, drifting by the same amount per showcase day. The
  map is a single real snapshot. The `clouds` setting hides it and stops its
  loading.
- **Saturn's rings.** `three/lib/rings.js`: an annulus in the planet's
  equator (oriented by the same tilt as the planet, no spin), textured by a
  radial strip (the texture row's `rings` column; radii in `RINGS`,
  calibrated against the real ring edges). Both views draw it. The lit face
  scatters by Lommel-Seeliger, so it stays bright with the Sun low; the unlit
  face glows only with light scattered through the ring, as tau (1 - a). The
  planet's shadow falls on the rings through the eclipse shader, with the
  planet as the only occluder. The rings' shadow on the planet (#50,
  `applyRingShadow`) is analytic too: each pixel's ray to the Sun crosses
  the ring plane at some radius, and the map's alpha there, as an optical
  depth scaled by `RING_SHADOW_TAU_SCALE` (1/3, near the measured values),
  dims the Sun by exp(-tau / mu0). With the Sun low the B ring's shadow is
  black and the C ring and Cassini Division let light through. Both shadows
  go with the `eclipses` setting, and `dimSunLight` (shader-patch.js) is how
  they hook the Sun's light. The body view lifts its key light 20° above the ring plane
  (`RING_LIGHT_ELEVATION_DEG`), because its usual light lies in the display
  equator and would leave the rings edge-on to the Sun. `e2e/rings.json`
  checks the plane against the IAU pole, the Sun's side against SPICE, both
  shadows and the radial map.
- **Shader patches** go through `three/lib/shader-patch.js`, which chains
  several patches on one material and gives each its own program-cache key
  (three keys on `onBeforeCompile`'s source by default, so one closure patched
  with different options could share a wrong program). The day/night patch
  is `three/lib/body-lighting.js`.
- **Settings.** The thresholds, the tier cap (`lod_max_tier`), the segments per
  tier and the overlay (`lod_overlay`: per-body tier/px/segments, frame time and
  estimated texture memory, bottom-right) are all settings, read live.
- **Variants.** `tools/textures/variants.py` builds them from the colour and
  cloud maps on disk (no network). It runs at the end of every texture fetch, or on its own
  with `docker compose run --rm textures --variants`. A missing variant falls
  back to the full map.
- **Images are committed (#30).** `assets/static/images` (maps and variants,
  about 38 MB) is in git, so a fresh clone renders with no fetch. `SHA256SUMS`
  there records the bytes (`sha256sum -c` works on the host); every fetch
  rewrites it, so `git diff` shows what a fetch changed. The fetch tool is the
  rebuild path: `--verify` checks the images against the list, and
  `--check-sources [--only Body]` re-fetches into a scratch folder to show
  whether a source still serves the same files.

**Interactive docs (issue #2 ✅):** SwaggerUI at `/api/docs` (live "Try it out",
linked from the home page), OpenAPI 3 spec at `GET /api/openapi`. Generated by
`open_api_spex` from the `operation` specs on the controllers plus the schema
modules in `lib/astro_playground_web/api_schemas.ex` (assembled in
`api_spec.ex`). Every endpoint is documented, including the texture write
CRUD (#33). Both docs routes run on their own router pipelines so a spec-build
error can't take down the JSON API.

**Error contract (#33).** The Python CLI scripts share
`priv/scripts/modules/cli.py`. Exit 0 means stdout is the JSON result. Exit 3
means SPICE couldn't compute it (unknown body, no ephemeris coverage, missing
kernel data) and stdout is a JSON `SpiceError`; anything else is a crash.
`Spicey.run_json/2` maps those to `{:ok, map}`, `{:error, :spice_error, map}`
or `{:error, :failed, status}`. The controllers return **422** (orientation
returns 404 `no_orientation_data`) or a JSON 500, never an HTML MatchError page.
`get_state` returns `{x,y,z,dx,dy,dz}` of `target` relative to `observer`
(`frame` defaults to ECLIPJ2000, aberration LT+S); with only `date`, it returns
`{given, et}`.

## Testing (#33, #34)

**`scripts/test.sh` is the one entry point.** With no arguments it maps every
file changed against `main` (committed, uncommitted and untracked) through
`scripts/test-map.txt` and runs only the suites those files need. It prints the
choice and why; `--dry-run` shows it without running anything.

```
scripts/test.sh                  # minimal suites for this branch's changes
scripts/test.sh --dry-run        # show the choice only
scripts/test.sh backend spice    # explicit suites; also e2e:<thread>, review:<set>, all
```

| Suite | What | Cost |
|---|---|---|
| `backend` | `mix test`: unit tests, request specs, mix task tests | ~1 s |
| `spice` | `mix test --only spice`: SPICE truth tests | ~4 s, needs kernels |
| `textures` | `tools/textures/test_*.py`: the map maths (normals, recentring, DEM resampling) and landmark checks on the committed images | ~5 s |
| `e2e` | Tier 1 headless assertions (`e2e/*.json`, see `e2e/README.md`) | ~10 s per scene; smoke is ~1 min |
| `review` | Tier 2 shots + per-shot checklists (`review/*.json`, see `review/README.md`) | ~2 min, plus judgement |

`backend`, `spice`, `textures` and `e2e` fail the run; `review` never does. Review prints a
contact sheet (`tmp/review/<stamp>/index.html`) and a `report.md` to walk.
**Use the change-based default.** Don't run the review for changes that can't
affect rendering (the map already skips it), and say which suites ran and why. When a change touches the
render path, walk the review set it selects and fill in `report.md`.

The raw backend commands, if needed:

```
docker compose exec -e MIX_ENV=test app mix test                  # unit + request specs (~1s, no kernels)
docker compose exec -e MIX_ENV=test app mix test --include spice  # + SPICE truth tests (needs kernels, ~4s)
```

- **No fixed waits in render specs.** Wait on a condition: `waitFor`, or
  `probe.settle()` after moving the camera (Focus dolly done, camera still,
  level of detail settled). Every `shot` settles first. `probe.pin` jumps the
  view's 40-day ephemeris window when the date is outside it, and throws if the
  clock or any buffer (the Sun's included) still doesn't cover the instant, so
  a test can't silently measure the wrong moment.
- **Request specs** (`test/astro_playground_web/requests/`) send real requests
  to **literal paths** through the full endpoint and assert on status plus the
  decoded JSON. Don't call controller functions, and don't use route helpers
  (`ConnCase` doesn't import them). Validate every JSON response against the
  OpenAPI spec with `assert_spec(body, "SchemaTitle")`.
- **`:spice` tests** (`use AstroPlayground.SpiceCase`) hit the real kernels
  through `priv/scripts`. They're excluded by default. They pin known truths:
  Mercury 7.00°, the Moon ~5.1°, Earth's obliquity 23.44°, radii and GM, and
  `get_state` direction. If any kernel is missing, `KernelFilesTest` fails
  **once per missing kernel** (all of them in one run), and the data tests skip
  rather than fail with noise.
- **Mix task tests** (`test/mix/tasks/`) cover every `mix astro.*` task.
  Preflight, check and upgrade use a fake NAIF (`AstroPlayground.NaifStub`:
  listings plus `.cmt` coverage). Doctor and upgrade use temp dirs through the
  `:kernels_paths` app env, so they never touch the real kernels,
  `meta_kernel.tm` or `kernels.ex`. Manifest is a `:spice` test, and it writes
  to a temp `--out`.
- **Unit tests** cover `AstroPlayground.Kernels`: manifest ↔ `meta_kernel.tm`
  sync, name parsing, and preflight with NAIF stubbed via `Req.Test` (the
  `:kernels_req_options` config in `config/test.exs`).
- Fixtures are in `test/support/fixtures.ex` (`object/1`, `barycenter/1`,
  `orbit/2`, `texture/2`).
- **New work adds tests where it can:** a request spec or unit test for
  backend changes, an e2e assertion for render behaviour that can be measured,
  and review shots with checklists for what only eyes can judge. Break the code
  once to make sure a new assertion can fail.

## Frontend map (`assets/js/`)

- `routes.jsx` — RR6 routes: `/barycenters/:id` → system view (`Barycenter.jsx`
  → `BarycenterModel.jsx`); `/planets|satellites|stars|dwarf_planets/:id` →
  single body (`Spheroid.jsx` → `SpheroidModel.jsx`); `/objects` → home page,
  now grouped by system (`components/SystemsView.jsx` — a collapsible section per
  barycenter, each with a renderability-gated "System view" CTA (live for
  `ok`/`lone`, disabled with a tooltip for `empty`) plus per-body "View body"
  links; reads `GET /home_manifest`; replaced the removed flat `SpiceObjectsTable.jsx`).
- `three/models/orbit.js`, `three/models/spheroid.js`, `three/lib/marker.js`
  (`Locator` — constant-pixel findability dots that fade as the real sphere
  resolves), `three/lib/lod.js` (level of detail, see above).
- `components/SettingsDialog.jsx` + `SettingsField.jsx` (the Settings dialog),
  `components/LodOverlay.jsx` (the LoD overlay).
- `components/BodySidebarTable.jsx` — info panel; shows the nominal-size warning
  row and texture provenance.

Barycenter DB ids: Solar System 1, Mercury 2 … Uranus 8, Neptune 9, Pluto 10.

## Verifying renders (headless Playwright)

Use the **`verify-render` skill** (`.agents/skills/verify-render/`, issue #9)
for ad-hoc checks. The driver it uses is the same one the e2e and review suites
use: `scripts/render/` (`run.sh`, `shot.js`, `page-helpers.js`). Write a spec
(goto / waitFor / shot / gui / select / set / follow / toggle / drag / wheel /
eval / assert), run `scripts/render/run.sh <spec.json|dir> <out-dir>`, then
Read the PNGs. It joins the compose network, uses swiftshader (software WebGL),
filters the benign semantic-ui-react `defaultProps`/`findDOMNode` noise, and
exits non-zero on a failed assertion or a real `PAGEERROR`. In dev builds the
live view is `window.__astro` (`three/lib/test-hook.js`), and `probe.*` pins the
clock and measures the scene; see `e2e/README.md`. Playwright is pinned to
`v1.48.0` to match the image. Anything worth keeping becomes an e2e assertion
or a review shot, not a scratch file.

Also verify trajectories directly:
`docker compose exec app python3 -c "import spiceypy as s; s.furnsh('priv/kernels/meta_kernels/meta_kernel.tm'); print(s.spkezr('705', s.str2et('2026-01-01'), 'ECLIPJ2000','NONE','7'))"`

**`mix astro.manifest`** is the automated home-page-link validator (issue #5
goal 1). It walks every seeded object plus the orbit parent/child graph and,
via a batch SPICE probe (`priv/scripts/renderability.py`), determines what each
link renders and whether it can — emitting a UI-ready, committed
`priv/render_manifest.json` (the data source for the grouped home page, goal 2)
plus a console report. Per-barycenter `status`: `ok` (multiple bodies with
orbital extent — animated view is meaningful), `lone` (a single body coincident
with its barycenter, i.e. a moonless planet like Mercury/Venus — renders, but as
a lone body with no orbital motion), `empty` (no child ephemeris resolves, so
nothing renders — the state Saturn was in before `sat427` was seeded; no system
is currently `empty`). Flags: `--out PATH`,
`--check` (exit non-zero if any system is `empty` — CI gate). Runs automatically
as the last step of `mix ecto.setup`, so the committed manifest regenerates on
seed/reset.

## Roadmap / open issues

Revival directions: (1) findability markers ✅ · (2) moon systems ✅ (Earth,
Jupiter, Mars, Saturn, Pluto, Uranus, Neptune — every system with available
ephemeris; Saturn's 14 named moons from `sat427.bsp`, six textured with NASA
public-domain enhanced-colour Cassini mosaics — Titan stays grayscale, and
the five co-orbitals stay bland; the map hunt after #40 added the five Uranian moons (Voyager 2, southern hemispheres), Deimos, Phoebe, and hand-drawn `synthetic` maps for Amalthea and Hyperion, plus relief for Mimas, Tethys, Dione, Rhea, Phoebe and Enceladus; the six Schenk maps were found half a turn out and fixed — see `BODIES.md`) · (3) **Sun + planets finale** (#4): the Sun as a point light among the
planets, a minimum on-screen size instead of a scale toggle, per-body orbit
windows (whole trails from Mercury to Pluto) and a log time slider up to
10,000×.

Open GitHub issues track the rest: #3 kernel caching/subsetting, #8 UI polish,
#9 project-specific Claude skills. Beyond the solar system: #21 background stars
and locations (stars will want their own minimum on-screen size, some as small
as 1 px by magnitude, not the bodies' `min_body_px`), #22 a galaxy map (AU and
light-years can't share a linear scale), #23 asteroids, #24 spacecraft (deep-space
probes have SPICE kernels; Earth-orbit satellites are TLE/SGP4, a second
backend), and #54 labels with leader lines for tiny bodies. Done: #10 system-view Focus + real Sun
lighting + "Now" (dolly to frame a followed body, lit by the true Sun direction,
jumpable to today's real positions — the "enhanced body view" is the system view
focused; see above), #1 axial tilt/spin (real pole +
`rotation_deg_per_day` from SPICE applied in both views — see below), #2
OpenAPI/Swagger docs (`/api/docs`), #5 home-page link validation + grouping
(`mix astro.manifest` + `SystemsView`), #6 fresh-clone setup, #7 kernel-version
upgrade check.

## Conventions & gotchas

- **Mainline is `main`** (renamed from `master`). "Always-works" gate: only
  advance mainline once it builds + boots. Direction work happens on feature
  branches off `main`.
- End commit messages with the `Co-Authored-By: Claude Opus 4.8` trailer.
- **Workflow: stop between tasks for validation** — don't batch multiple
  deliverables without checking in.
- **three r170:** `setFromPoints` reuses an existing attribute and won't grow it
  → pre-allocate a `DynamicDrawUsage` buffer + `setDrawRange`. `SphereGeometry`
  poles are on local +Y; scene up is +Z (ecliptic normal).
- **Small pieces.** Prefer many small, focused modules to a few large ones: one
  React component per file, with sub-pieces (a settings field, a button) in
  their own files, not nested in the parent's. Say how the work is split when
  presenting it.
- **Env is WSL2** — keep the whole stack in Docker; avoid Windows-node hazards.
  The `node`/`npm` on the default PATH may be Windows binaries; if the host needs
  Node, use `mise exec -- node` (`mise.toml` pins Node 22).
- **Docker is Docker Desktop's WSL integration.** If `docker` fails with
  `Input/output error`, Docker Desktop isn't running or its WSL integration is
  off; that's fixed on the Windows side. If a build hangs fetching an uncached
  base image or hex packages, or `git push` can't resolve `github.com`, WSL's DNS
  is flaking: retry. The durable fix for builds is daemon DNS in Docker
  Desktop's Docker Engine settings (`/etc/docker/daemon.json` in the distro does
  nothing); for the host, a static `/etc/resolv.conf` with
  `generateResolvConf=false` in `/etc/wsl.conf`.
- **Vite can miss edits to `priv/preferences.defaults.json`** (it's outside
  the SPA's root, on a bind mount) and keep serving the old copy. After editing
  it, `docker compose restart assets`.
- `BODIES.md` documents all seeded bodies.
