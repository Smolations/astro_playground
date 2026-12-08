---
name: add-texture
description: >-
  Add or update a body's surface texture in AstroPlayground, honestly. Use when
  a body should get imagery (a new moon from add-moon-system, the Sun+planets
  finale, a better map for an existing body). Encodes the provenance + fidelity
  discipline this project treats as load-bearing: find a legitimately-licensed
  source, record license/attribution (CC BY credit is legally required), set
  fidelity truthfully (real / partial / synthetic — never dress up invented or
  enhanced imagery as measured data), wire the three sources that must agree
  (manifest.py, seeds.exs, BODIES.md), fetch/process, and verify. Triggers:
  "add a texture", "texture <body>", "give <moon> a surface map", "update the
  <body> map", "is this texture real", "where did this texture come from",
  "wire up imagery", "fetch textures".
---

# Add a texture (with provenance + fidelity honesty)

This project renders on **real** ephemerides and holds its imagery to a matching
standard: every texture records where it came from, under what license, and how
honest it is. Two correctness dimensions make this more than a file copy:

- **License is legal, not cosmetic.** Solar System Scope maps are **CC BY 4.0** —
  credit is required *wherever the texture is shown*. Provenance columns
  (`source` / `source_url` / `license` / `attribution`) carry that credit.
- **Fidelity is honest, not flattering.** `real` = imagery-derived global mosaic;
  `partial` = real mission data with gaps/one hemisphere/interpolation;
  `synthetic` = artistic/procedural, **not measured surface**. Never label
  invented or gap-filled imagery `real`. "A project built on real ephemerides
  should not quietly present fiction as measurement."

A body with **no** legitimate source stays **untextured** (renders as a bland
sphere — non-fatal). Don't invent imagery to fill a gap; record it in the
manifest's `UNOBTAINABLE` list so nobody re-researches it.

## The three sources that must agree

| Source | Role | What you add |
|---|---|---|
| `tools/textures/manifest.py` | fetch plan **+ provenance source of truth** | an entry in the right `TIER` list via `_sss` / `_usgs` / `_schenk` |
| `priv/repo/seeds.exs` → `Seeds.Tex.*` | the DB rows | one `Seeds.Tex.{sss,usgs,schenk}(body, map:/normal:/emissive:, fidelity:)` call |
| `BODIES.md` | human rationale | the body's `**Texture:**` / `**Normal source:**` lines |

They are kept in sync **by hand** — so after wiring, run `scripts/check_sync.py`
(below), which joins manifest↔seeds by filename and flags any drift.

The processed images live in `assets/static/images/` and **are committed**
(#30), with `SHA256SUMS` listing their checksums. Every fetch rewrites that
list, so you commit the new or changed images and the list along with the
three sources above.

## Step 1 — Find a source, and decide its license + fidelity

Prefer, in order, sources this project already trusts (each has a manifest helper):

- **Solar System Scope** (`_sss`, CC BY 4.0) — the Sun, gas/ice giants (always
  `synthetic`: no solid surface), and good inner-planet/Moon maps.
- **USGS Astrogeology / Astropedia** (`_usgs`, public domain, mission-derived) —
  real mosaics and DEMs for many solid bodies. GeoTIFF, often huge (use the ~1k
  previews; full-res URLs live in `HIRES_NOTES`).
- **Schenk 2014 Cassini enhanced-colour** (`_schenk`, NASA public domain via
  Commons) — the mid-size Saturn icy moons. **Enhanced** colour (IR-GRN-UV
  exaggerates real composition; the moons are near-neutral gray) — still `real`
  data, but say "enhanced colour" in the attribution.

Confirm the license explicitly (PD or an attribution-compatible CC license) and
pick fidelity truthfully. If nothing legitimate exists, add the body to
`UNOBTAINABLE` in `manifest.py` and stop — leave it untextured.

## Step 2 — Add the manifest entry (provenance source of truth)

In `tools/textures/manifest.py`, append to the fitting `TIER` list using the
helper that matches the source. The `out` filename is what seeds.exs references
and what lands in `assets/static/images/`:

```python
# color map, Schenk enhanced-colour Saturn moon:
_schenk("Hyperion", 607, "<commons-path>.jpg", "hyperion_2k_color.jpg"),

# USGS color; `mission` becomes part of source + attribution:
_usgs("Hyperion", 607, "<ckan-download-url>", "hyperion_1k_color.jpg",
      "partial", "Cassini ISS"),
```

`kind` defaults to `color`; pass `kind="normal"`/`"emissive"`/`"specular"`/`"clouds"`/`"rings"` for other maps. A `rings` map is a radial strip (inner edge on the left, alpha = coverage); its radii go in `RINGS` in `assets/js/three/lib/rings.js`, calibrated against known ring edges.
A **normal map from a DEM** uses `_dem(...)` (TIER5): it sets `from_dem=True`
(the tool *derives* it by elevation gradient — not a format conversion) and
needs `radius_km` (physical slopes) and `strength` (the baked exaggeration,
usually 4; the Relief strength setting scales it again). Add `height_scale` if
the DEM isn't in metres and `raw={"width", "height", "dtype"}` for a headerless
PDS raster. Normal maps must end `.png` (JPEG artifacts corrupt the encoded
vectors); color maps are `.jpg`.

**Check the longitude convention.** The app wants lon 0 at the image centre;
many USGS/PDS products put 180 there (the `.cmt`/label or the GeoTIFF's
`gdalinfo` origin says which). Mark those `center_lon=180` and the tool rolls
them. A map half a turn out still looks like a planet, so add a landmark check
to `tools/textures/test_landmarks.py` (a feature you know the lon/lat of).

## Step 3 — Fetch + process

```bash
docker compose run --rm textures --list                 # preview the plan, fetch nothing
docker compose run --rm textures --only Hyperion        # fetch just this body
docker compose run --rm textures --tier 4               # or a whole tier
docker compose run --rm textures --only Hyperion --force # re-fetch existing
```

The tooling (behind the compose `tools` profile) downloads with a browser UA +
backoff (Commons/USGS rate-limit), transcodes GeoTIFF→JPEG via `gdal_translate`,
downsamples to `max_width`, and derives normal maps from DEMs with numpy. Output
goes to `assets/static/images/`. Missing fetches are non-fatal. Every run ends
by building the level-of-detail variants of the colour maps (`variants.py`:
64 px and 512 px copies under `images/lod/`, #30). A new colour map gets them
automatically; for a hand-placed one, run `docker compose run --rm textures
--variants`.

## Step 4 — Seed the DB row (keep it in sync with the manifest)

In `priv/repo/seeds.exs`, add a `Seeds.Tex` call for the body var (it must
already exist — see the **add-moon-system** skill). Use the helper matching the
manifest source; `map:` / `normal:` / `emissive:` filenames and `fidelity:` must
**match the manifest entry exactly**:

```elixir
Seeds.Tex.schenk(hyperion, map: "hyperion_2k_color.jpg", fidelity: :real)
Seeds.Tex.usgs(charon, "New Horizons LORRI/MVIC",
  map: "charon_1k_color.jpg", normal: "charon_1k_normal.png", fidelity: :partial)
```

The helper fills `source`/`source_url`/`license`/`attribution`/`resolution`; your
fields override `map`/`normal`/`emissive`/`specular`/`clouds`/`rings`/`fidelity`. The field must match the
map's `kind` (color→`map:`, normal→`normal:`, emissive→`emissive:`, specular→`specular:`,
clouds→`clouds:`, rings→`rings:`).

When the normal map comes from a different source than the colour map (a
NASA/USGS DEM under a Solar System Scope colour map), pass `relief:` with the
manifest entry's exact `attribution`; the row then credits both, and
`check_sync.py` checks the string:

```elixir
Seeds.Tex.sss(mars, map: "mars_2k_color.jpg", normal: "mars_2k_normal.png",
  relief: "NASA / GSFC (MGS MOLA)", fidelity: :real)
```

## Step 5 — Document in BODIES.md

Add/update the body's entry in the matching system section:

```
### Hyperion — SPICE `607` — satellite

<one line on the body and why it looks this way>
- **Texture:** NASA/Cassini enhanced-colour (Schenk 2014) — `real` (enhanced)
- **Normal source:** none available.
```

## Step 6 — Verify

```bash
.claude/skills/add-texture/scripts/check_sync.py     # manifest <-> seeds drift (host, no Docker)
scripts/test.sh textures                             # map maths + landmark checks
docker compose run --rm app mix ecto.reset           # re-seed so the DB row exists
```

`check_sync.py` exits non-zero on any **ERROR** (a seeded file with no manifest
provenance, or a fidelity/kind/source disagreement); **WARN**s (a fetchable map
not yet seeded) don't fail. Then **use the verify-render skill** to screenshot
the body and confirm the map actually wraps (single-body view, or `Focus body`
in the system view). Check the texture reads right-side-up and isn't a bland
sphere.

## Step 7 — Commit (sources, images and checksums)

```bash
docker compose run --rm textures --verify   # images on disk match SHA256SUMS
git add tools/textures/manifest.py priv/repo/seeds.exs BODIES.md assets/static/images
```

Check `git status assets/static/images` first: only the body you added (its
map, any detail maps, its `lod/64` and `lod/512` variants) and `SHA256SUMS`
should change. Another image changing means a fetch re-downloaded it and the
source now serves different bytes; look at it before committing.

## Gotchas

- **Three-way sync is manual.** `check_sync.py` is the guard; run it before
  committing. A seeded filename with no manifest entry is an ERROR — it has no
  recorded license and can't be rebuilt.
- **Is a source still stable?** `docker compose run --rm textures
  --check-sources --only <Body>` re-fetches into a scratch folder and compares
  with `SHA256SUMS`, without touching the committed images. A failed fetch
  means the source moved; "changed" means it now serves different bytes.
- **Fidelity dishonesty is the cardinal sin.** Enhanced colour, gap-fill, and
  single-hemisphere coverage are `partial`/documented, never silently `real`.
  Artistic maps are `synthetic`.
- **CC BY credit must survive to the UI.** The attribution isn't just a DB
  column — it's shown via the body sidebar's texture provenance. Don't drop it.
- **GeoTIFF can't reach a browser** — it must be transcoded; three.js/WebGL can't
  decode TIFF. Normal maps stay PNG.
- **No source ≠ a problem to force.** Untextured renders fine; `UNOBTAINABLE`
  documents the dead end.
