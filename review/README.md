# Tier 2: defined visual review

Some things can only be judged by looking: texture seams, how soft a
terminator is, whether a view is bright and legible. Pixel diffing doesn't work
here, because software-WebGL output drifts between runs. Instead each review set
produces a fixed, named set of screenshots (pinned clock and spin, scripted
camera), and **every shot carries a written checklist** saying exactly what to
verify. The review is a quick, repeatable walk of those checklists.

```bash
scripts/test.sh review               # every set
scripts/test.sh review:daynight      # one set
```

The output goes to `tmp/review/<stamp>/`:

- `index.html`: the contact sheet, with every shot beside its checklist;
- `report.md`: the checklist to fill in.

A review never fails the test run. The verdict is a judgement.

## Sets

| Set | Shots |
|---|---|
| `daynight.json` | Earth in the system view at 2026-01-01T00:00 UTC, swept about two perpendicular axes: sunward, dawn quarter, night, dusk quarter, north pole, south pole. Then moonlight and earthshine at full, quarter and new moons, plus the crescent Moon's ashen glow, and terrain relief at 3x over the Himalayas at sunrise. |
| `system.json` | Earth, Jupiter (with ellipse guides), Saturn and Pluto overviews, pinned 20 days into the window so the trails show, plus a Moon Focus close-up. |
| `maps.json` | Surface maps (#40): landmarks at local noon at the disc centre (Pluto's heart, Callisto's Valhalla, Europa's trailing hemisphere, Titan's Xanadu), and relief at the terminator on the Moon, Mars (Tharsis at morning), Mercury and Charon. Then body views of bodies first mapped in the hunt: Miranda (from below, its mapped south), Deimos, Phoebe, Hyperion, and Mimas' SPC relief. Landmarks on Saturn's moons in the body view (`probe.faceLon`): Odysseus on Tethys, Herschel on Mimas, Dione's trailing wisps, Iapetus' dark leading side. Saturn's rings from their lit and unlit faces and in the body view. |
| `solar-system.json` | The Sun and planets (#4) at 2026-12-08: the overview (whole orbits, planets at the minimum size, the Sun's glow), the Sun close up, and Earth, Saturn and Neptune Focused at true scale, each lit by the point light from its own direction. |
| `body.json` | The single-body showcase for Earth, the Moon, Jupiter, Saturn, the Sun and Pluto, with the spin pinned at 0. Then Earth swept east–west and toward a pole. |

## Walking a review

1. Open `index.html` (or Read each PNG).
2. For each shot, check every item. Mark it `[x]` in `report.md`. On a fail,
   leave it unchecked and add a note under the shot saying what is wrong.
3. Write the verdict at the bottom. Report any failures, with the shot name.

Claude does this by Reading each PNG and filling in `report.md`. It must not
pass an item it can't actually see in the image.

**Baseline (optional).** After a review is approved, keep that folder, e.g.
`cp -r tmp/review/<stamp> tmp/review/approved`. Next time, compare a shot
side by side with its approved version. A change is approved by judgement
against the checklist, not by a pixel threshold.

## Writing review shots

A shot step takes a `check` list:

```json
{ "shot": "earth-night", "clip": [300, 300, 1000, 1000], "check": [
  "Fully dark disc centred on Europe and Africa at local midnight.",
  "No daylight anywhere and no grey wash; the ocean is near black." ] }
```

- Pin everything first: `probe.pin(utc)` in the system view, `probe.pinSpin(0)`
  in the body view.
- Write checks a reviewer can confirm in seconds, naming places, directions and
  rough values. "Terminator cuts North America near 90–100°W" is checkable;
  "lighting looks right" is not.
- Check the facts behind a statement (SPICE, an ephemeris) before writing it,
  then confirm the current, correct render actually satisfies it.
- Known issues go in the checklist as `KNOWN ISSUE: ...`, with the issue that
  tracks them, so the reviewer doesn't re-discover them.

## Coverage: what each tier proves

A feature that's only partly checkable automatically says so here.

| Feature | Tier 1 (automatic, `e2e/`) | Tier 2 (eyes, `review/`) |
|---|---|---|
| Every home-page link loads | **Fully automatic:** `smoke` (no page errors, draws, finite bodies) | none |
| Real tilt and rotational phase (system view) | `physics`: subsolar and sub-Earth points within 0.5° of SPICE | **Partly:** `daynight`, the texture lines up with the geography and has no seams or pinching |
| Day/night and city lights | `controls`: the lights factor is 0 in daylight and 1 at night (from pixels) | **Partly:** `daynight`, twilight softness, a legible dark side, no grey haze |
| Moonlight and earthshine | `moonlight`: phase and direction vs SPICE; only the source-facing night hemisphere is lit (pixels) | **Partly:** `daynight` moonlight shots, how strong it reads, that night still looks like night, the ashen glow |
| Sunlight brightness modes | `lighting`: intensity per mode at a known AU; k persists across views | **Partly:** `system` and `body`, outer systems dim but legible, the Received readout |
| Focus and zoom cap | `controls`: 4.5 radii framing and a 3-radius cap | **Mostly automatic:** `system` luna-focus framing |
| Now | `controls`: clock at real time, lighting, trail continuity | none |
| Orbits, trails, guides, markers | `controls`: the trail follows the orbit across a jump; `smoke`: finite positions | **Partly:** `system`, smooth arcs, coplanarity, framing, marker legibility |
| Single-body showcase view | `smoke`; `lighting` (Showcase = 1 AU, True = 1/r²) | **Mostly eyes:** `body`, consistent framing and tilt, seams, provenance badges |
| Textures and provenance badges | `textures`: landmarks sit at their real longitudes in the image files | **Partly:** `body`; `maps`, the landmarks on the rendered body |
| Saturn's rings | `rings`: plane, Sun side, planet shadow, ring shadow on the planet, unlit face, radial map (pixels) | **Partly:** `maps` saturn-rings-*, that the rings look like rings: gaps, translucency, shadow edge |
| Terrain relief (normal maps) | `lod`: the setting reaches both views and changes the picture (pixels); `relief`: each derived map loads and shades the right way (Olympus Mons) | **Partly:** `daynight` earth-relief-himalaya, `maps` relief shots, that it reads as terrain, with no artifacts |
| API contract | backend suite (#33) | none |
