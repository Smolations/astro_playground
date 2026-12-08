# Supported Bodies

Every object AstroPlayground tracks, why it looks the way it does, and where its
surface imagery comes from.

Physical constants (radii, GM, orientation) are **not** listed here — they are
read live from NASA/NAIF SPICE kernels at request time via
`priv/scripts/size_and_shape.py` and `orientation.py`, so this document never
goes stale against them. What *is* listed here is the stuff SPICE cannot tell
us: what a body looks like, and how much of that appearance is real.

## How to read this

Bodies are grouped by system. Each entry notes its SPICE ID, and two things
that matter for rendering:

- **Texture** — the colour/albedo map wrapped around the sphere.
- **Normal source** — a DEM (digital elevation model) or shape model that can
  be converted into a normal/bump map for surface relief. USGS publishes DEMs,
  not normal maps; the conversion is ours to do. **Shipped** marks the bodies
  that have one (see *Relief* below).

**Fidelity** is recorded per texture in the database (`textures.fidelity`) and
is the honest part of this project:

| Fidelity | Meaning |
|---|---|
| `real` | Imagery-derived global mosaic, substantially complete coverage. |
| `partial` | Real mission data, but incomplete — one hemisphere only, or gaps interpolated/filled. |
| `synthetic` | Artistic or procedural composite. Not measured surface data. |

This distinction is not pedantry. Several of the most widely-circulated
"planet textures" on the internet are partly or wholly invented, and a project
built on real ephemerides should not quietly present fiction as measurement.

## Summary

Of **47 physical bodies** tracked (plus 10 barycenters, which have no surface),
**34 carry a texture** (from `priv/repo/seeds.exs`):

- **17** `real`: a genuine, substantially complete map.
- **10** `partial`: real mission data with large gaps (hemisphere-only flybys).
- **7** `synthetic`: the Sun and the four giants (no solid surface to map),
  plus Amalthea and Hyperion, whose only global maps are hand-drawn relief.
- **13** have nothing usable: small moons never resolved, listed in
  `UNOBTAINABLE` in `tools/textures/manifest.py`.
- **14** have a normal map for relief (see *Relief* below).

Normal maps are far scarcer than colour maps. Notably **Io, Ganymede and
Callisto have excellent colour but no usable global topography.**

### Relief (#40)

#40 shipped eight normal maps (the hunt after it added six of Saturn's moons;
see *The Saturn system*). Earth's is Solar System Scope's own, and seven
are **derived** by `tools/textures/fetch.py` from public-domain elevation
models: Mercury, Venus, the Moon, Mars, Phobos, Pluto and Charon. The tool
area-averages the DEM down to the texture's size and takes physical slopes
(metres per metre, from the body's radius, with east-west spacing shrinking by
cos(latitude)). It encodes them in three.js' convention (red = east, green =
north, blue = up). A DEM's no-data texels are drawn flat, not as a cliff.

Real slopes at a 2K texel (about 5 km on the Moon) are a few degrees and
vanish even at a terminator, so each map bakes in an exaggeration
(`strength` in the manifest, usually 4×), and the **Relief strength** setting
scales it again at runtime. The relief is real; its height is stylised.
Where the colour map comes from Solar System Scope and the relief from NASA or
USGS, the texture row credits both (`relief:` in `seeds.exs`).

Several USGS and PDS products put longitude 180 at the image centre; the app
expects 0 there. The manifest marks those (`center_lon: 180`) and the tool
rolls them by half a map. Before #40, Europa, Ganymede, Callisto, Pluto and
Titan were all half a turn out: Pluto's heart faced Charon instead of away.

---

## The Sun

### Sol — SPICE `10` — star
No true surface exists to map; the photosphere is a plasma boundary, not
terrain. Any "sun texture" is illustrative granulation.

- **Texture:** Solar System Scope 2K/8K — `synthetic`
- **Normal source:** none, and none is meaningful.

A future improvement worth making: the Sun is currently rendered as a flat grey
sphere like everything else. `three/models/spheroid.js` already contains an
unused glow-shader (`getGlowSphere`) intended for exactly this.

---

## Inner planets

### Mercury — SPICE `199` — planet
Extremely well mapped by MESSENGER (2011–2015).

- **Texture:** USGS MESSENGER MDIS global colour mosaic, 665 m/px — `real`
- **Normal source:** USGS MESSENGER global DEM, 665 m/px ✅ **shipped**
  (`mercury_2k_normal.png`)
- **Caveat:** ~97–99% coverage; minor polar gaps.

### Venus — SPICE `299` — planet
A special case worth understanding. Venus' surface is permanently hidden under
cloud, so the "map" is **Magellan radar backscatter**, not visible-light albedo.
It shows roughness and slope, not colour. Rendering it as if it were a
photograph is a small scientific lie we should at least label.

- **Texture:** USGS Magellan C3-MDIR global mosaic, ~2 km/px — `real` (radar)
- **Normal source:** Magellan GTDR/GEDR radar altimetry ✅ **shipped**
  (`venus_2k_normal.png`, from the USGS 4641 m global topography). Altimetry
  gaps are drawn flat.

### Earth — SPICE `399` — planet
The only body where we have better data than we can use.

- **Texture:** NASA Blue Marble, 1 km (500 m "Next Generation") — `real`
- **Normal source:** SRTM (~30–90 m) and GTOPO30 (~1 km global) ✅
- **Caveat:** SRTM covers only 60°N–56°S, land only, no bathymetry.

- **Night lights (emissive):** Solar System Scope 8K night map (city lights),
  downsampled to 2K — `real`, CC BY 4.0. In the
  system view it is shown only on the hemisphere facing away from the Sun, fading
  in across the terminator, so the day map and city lights trade places as Earth
  turns.

- **Ocean mask (specular):** Solar System Scope 2K specular map (white =
  water), a TIFF transcoded losslessly to PNG — `real`, CC BY 4.0. It drives
  the ocean glint: water is smoother than land, so the Sun leaves a bright
  patch on the sea and none on land (the **Ocean glint** setting). Near tier
  only.
- **Clouds:** Solar System Scope 2K cloud map — `real` imagery, CC BY 4.0, but
  a **single snapshot**, not the clouds at the time shown. It's the alpha of a
  shell 0.8% above the surface (higher than real cloud tops, ~0.16%, so the
  low-poly far sphere doesn't poke through), drifting east at a stylised
  10°/day. Lit like Earth: dark at night, moonlit at full moon. The **Clouds**
  setting turns it off.

With normal, night-lights, specular and cloud maps, Earth uses the whole
Solar System Scope multi-map set, the richest available for any body.

---

## The Earth–Moon system

### Luna — SPICE `301` — satellite
After Earth, the best-mapped body in the solar system.

- **Texture:** USGS LRO LROC WAC global mosaic, 100 m/px — `real`
- **Normal source:** USGS LRO LOLA DEM, 118 m/px ✅ **shipped**
  (`moon_2k_normal.png`, from LOLA via NASA SVS's CGI Moon Kit `ldem_16`, the
  same data at 16 px/degree in a 66 MB file instead of 8 GB)
- **Caveat:** essentially none. Near-complete global coverage.

---

## The Mars system

### Mars — SPICE `499` — planet
- **Texture:** USGS Viking MDIM 2.1, 232 m/px — `real` (newer THEMIS/CTX mosaics exist)
- **Normal source:** MGS MOLA DEM, 463 m/px ✅ **shipped**
  (`mars_2k_normal.png`, from the PDS MEGDR at 16 px/degree)
- **Caveat:** essentially complete.

### Phobos — SPICE `401` — satellite
Surprisingly well imaged for a 22 km rock, thanks to Mars Express.

- **Texture:** USGS Mars Express SRC global mosaic, 12 m/px — `real`
- **Normal source:** HRSC DEM 100 m/px, plus a stereophotoclinometry shape model ✅
  **shipped** (`phobos_normal.png`, from the USGS 2 px/degree HRSC DEM, not
  exaggerated). Phobos' lumpiness is a fair part of its radius, so on our
  sphere the normals carry its shape as well as its craters.
- **Caveat:** irregular body — the shape model, not a sphere, is the ground truth.

### Deimos — SPICE `402` — satellite
The weakest body in the inner solar system. No dedicated global mosaic was
found; the standard imagery traces to a single 1977 Viking pass.

- **Texture:** Stooke's global photomosaic (Viking plus MRO HiRISE), from the
  PDS Stooke Small Bodies Maps V3.0 — `real`, grayscale (`deimos_2k_gray.jpg`).
  Public domain with a required citation, which is the row's attribution.
- **Normal source:** no verified downloadable shape model.

---

## The Jupiter system

### Jupiter — SPICE `599` — planet
A gas giant: the "surface" is cloud tops. USGS does not map it.

- **Texture:** NASA Cassini global map (60°S–60°N) or Solar System Scope — `synthetic`
- **Normal source:** none (no solid surface).
- **Caveat:** polar regions beyond ±60° are absent from the Cassini map; filling
  them requires Juno data.

### Io — SPICE `501` — satellite
- **Texture:** USGS Galileo SSI global colour merge, ~1 km/px — `real`
- **Normal source:** ❌ none — only a control-point network, no raster topography.
- **Caveat:** coarser on the Jupiter-facing side. Io resurfaces itself
  volcanically, so any map is a snapshot with a shelf life.

### Europa — SPICE `502` — satellite
- **Texture:** USGS equirectangular mosaic v3, ~500 m/px best — `real`
- **Normal source:** partial — five local Galileo stereo DTMs, no global DEM.
- **Caveat:** genuine coverage gaps between imaged swaths (worst areas ~19.5 km/px).

### Ganymede — SPICE `503` — satellite
- **Texture:** USGS Voyager/Galileo colour global mosaic, 1.435 km/px — `real`
- **Normal source:** ❌ none — no resolvable large-scale topography.
- **Caveat:** largest moon in the solar system; full coverage.

### Callisto — SPICE `504` — satellite
- **Texture:** USGS Voyager/Galileo global mosaic, 1.0 km/px — `real`
- **Normal source:** ❌ none found.

### Amalthea — SPICE `505` — satellite
- **Texture:** Stooke's **hand-drawn shaded-relief** map (PDS Stooke Small
  Bodies Maps) — `synthetic`. It is drawn from the Galileo and Voyager frames
  (~5.4 km/px partial disks), so it's an interpretation, not a photomosaic,
  and its shading is baked in from one light direction.
- **Normal source:** triaxial shape model only (Thomas et al. 1998, ~125×79×64 km).

### Thebe `514`, Adrastea `515`, Metis `516` — satellites
Small inner moons, imaged only as partial disks at ~7.5 km/px (Adrastea is
essentially unresolved).

- **Texture:** ❌ none usable.
- **Normal source:** crude shape models only.
- **Honest option:** render as low-poly procedural ellipsoids and label them as
  such, rather than inventing a surface.

---

## The Saturn system

### Saturn — SPICE `699` — planet
- **Texture:** Solar System Scope — `synthetic`
- **Normal source:** none (gas giant).
- **Caveat:** worth knowing that NASA's own 3D-resources Saturn map is explicitly
  labelled *"Fictional"*. The USGS Voyager 1 airbrush mosaic is real but old and
  low resolution.
- **Rings:** Solar System Scope's 2K ring profile (`saturn_rings_2k.png`,
  CC BY 4.0, `synthetic`: an artist's radial colour and transparency strip,
  kept byte for byte). Its radial scale was calibrated against the real ring
  edges: the C ring's inner edge, the B ring's inner edge, both sides of the
  Cassini Division and the A ring's outer edge fit 33.96 km per pixel, so the
  strip spans 71,440 to 140,990 km. The fit puts the Encke Gap within 7 px of
  the dip in the strip. The rings sit in Saturn's true equator, and the
  planet's shadow falls across them; the rings' shadow on the planet isn't
  modelled. See `three/lib/rings.js` for the lighting.

**Saturn's 14 named moons are now tracked** (ephemeris only, via `sat427.bsp`):
the 9 majors — Mimas `601`, Enceladus `602`, Tethys `603`, Dione `604`, Rhea
`605`, Titan `606`, Hyperion `607`, Iapetus `608`, Phoebe `609` — plus the
co-orbitals Helene `612`, Telesto `613`, Calypso `614`, Methone `632`,
Polydeuces `634`. **Seven now carry textures.** The six mid-size icy moons —
Mimas, Enceladus, Tethys, Dione, Rhea, Iapetus — use NASA public-domain
**enhanced-colour** global mosaics (Cassini ISS, P. Schenk 2014, PIA18434–18439
from the NASA Photojournal; `real`). These are exaggerated IR-GRN-UV
composites, not true colour — the moons are near-neutral gray to the eye — so
the provenance panel says so. They're **centred on 180°**: until the roll was
added, all six rendered half a turn out. Matched against each moon's
independent SPC relief, Dione, Rhea and Tethys line up at exactly 0° after the
roll (and not before); Herschel on Mimas, Odysseus on Tethys and Iapetus' dark
leading hemisphere land where they should (`test_landmarks.py`).
Colour is also the only route that covers **Mimas** at all (USGS has no Mimas
photomosaic). **Titan** has no public-domain colour surface map, so it keeps the
USGS grayscale 938 nm ISS mosaic (`partial` — coarse, haze-limited).
**Phoebe** uses the Cassini flyby map PIA07775 (`partial`: black where
unseen; lon 0 at the centre, confirmed by cross-correlating it with the SPC
albedo map). **Hyperion** has only Stooke's hand-drawn shaded relief
(`synthetic`, shading baked in). The five co-orbitals have no global map.

**Relief:** Mimas, Tethys, Dione, Rhea and Phoebe get normal maps from
Gaskell's Cassini stereophotoclinometry radius maps (PDS, 2025), and
Enceladus from Bland et al. 2019 (USGS; 93% coverage, with some gridding
ripple). Tethys' and Dione's models come as an equatorial band (to ±55°) and
two polar stereographic caps; the fetch warps all three onto one global grid
(`mosaic_dem`, the band on top), for full coverage with no seam. Enceladus'
relief follows its DEM's label (centred on 180, east positive); unlike the
others, its 2.2 km grid is too coarse to confirm the longitude against the
USGS ISS mosaic, which does confirm the colour map. For the round moons
the best-fit ellipsoid is subtracted first, so their bulk shape isn't painted
on a sphere as shading; Phoebe, irregular, keeps its shape (as Phobos does).
Herschel lands at 112°W on Mimas, Tirawa at 151°W 34°N on Rhea and Odysseus
at 129°W 33°N on Tethys, as they should. Titan's RADAR topography (269 MB,
mostly interpolated) isn't wired. The ring/inner
shepherds (Janus, Epimetheus, Atlas, Prometheus, Pandora, Pan, …) are not in
`sat427` and stay untracked.

---

## The Uranus system

Everything here traces to a **single Voyager 2 flyby in January 1986**.
All five moons now carry the USGS (Tammy Becker) Voyager mosaics from the
JPL/Caltech planetary-maps set, public domain, from NASA's 3D Resources
(also on Wikimedia Commons, which rate-limits scripted downloads):
grayscale, southern hemisphere only, the unseen north black. USGS's own
products are a PDF airbrush map (I-1920) and unreleased stereo topography, so
these are the usable rasters. Their centre longitude isn't stated; on Miranda
the three coronae (Arden 74°E, Elsinore 257°E, Inverness 326°E) only fit lon
0 at the centre with east to the right, and the set shares one convention. Uranus'
extreme axial tilt meant the northern hemispheres of its moons were in darkness
during the encounter, so roughly half of every Uranian moon has *never been
seen by anything*. All five are `partial`, permanently, until a new mission goes.

### Uranus — SPICE `799` — planet
- **Texture:** Solar System Scope 2K — `synthetic`
- **Caveat:** Voyager 2 saw a nearly featureless disk. The commonly used texture
  is **explicitly gap-filled with fictional terrain**. There is no real global
  photomosaic of Uranus.

### Miranda — SPICE `705` — satellite
The most visually spectacular of the group — giant fault scarps and coronae.

- **Texture:** USGS/JPL Voyager 2 mosaic (`miranda_1440x720_gray.jpg`) — `partial`
- **Normal source:** Schenk stereo DEM ~250 m/px, listed by USGS as unreleased.
- **Caveat:** only the southern crescent was seen close up.

### Ariel — SPICE `701` — satellite
- **Texture:** USGS/JPL Voyager 2 mosaic, ~2.4 km/px (`ariel_1440x720_gray.jpg`) — `partial`
- **Normal source:** Schenk & Moore (2020) stereo DEM ~1 km/px (southern only);
  no public raster found.
- **Caveat:** only ~35–40% imaged.

### Titania — SPICE `703` — satellite
- **Texture:** USGS/JPL Voyager 2 mosaic, ~3.4 km/px (`titania_1440x720_gray.jpg`) — `partial`
- **Normal source:** Schenk stereo DEM (partial), listed by USGS as unreleased.
- **Caveat:** ~40% imaged, only ~24% at mapping quality.

### Umbriel — SPICE `702` — satellite
- **Texture:** USGS/JPL Voyager 2 mosaic, ~5.2 km/px (`umbriel_1440x720_gray.jpg`) — `partial`
- **Normal source:** ❌ none — no useful stereo/DEM is constructible; only crude
  limb profiles.
- **Caveat:** worst of the five (~20% at mapping quality).

### Oberon — SPICE `704` — satellite
- **Texture:** USGS/JPL Voyager 2 mosaic, ~6 km/px, blurry (`oberon_1440x720_gray.jpg`) — `partial`
- **Normal source:** ❌ limb profile only (which is how its 11 km mountain was found).
- **Caveat:** ~40% imaged, ~25% at mapping quality.

---

## The Neptune system

### Neptune — SPICE `899` — planet
- **Texture:** Solar System Scope, **2K only** — `synthetic`
- **Normal source:** none (ice giant).
- **Caveat:** one Voyager 2 flyby; no real global photomosaic.

### Triton — SPICE `801` — satellite
A captured Kuiper Belt object and one of the few geologically active worlds in
the outer system — a high-value body despite the data being 1989-vintage.

- **Texture:** P. Schenk's Voyager 2 global colour map, PIA18668 (600 m/px,
  NASA Photojournal), at 2K — `partial`. The same map as the USGS 1K mosaic
  used before (r = 0.998), at twice the resolution. The colours are "enhanced
  to bring out contrast but a close approximation to Triton's natural colors"
  (the caption).
- **Normal source:** ❌ none — a single flyby gave no stereo coverage.
- **Caveat:** the north was in darkness at the 1989 flyby, so the map is black
  above about 20°N (61% of it has data). Only the sunlit south was imaged.
  This is exactly the case the `partial` label exists for.

### Nereid — SPICE `802` — satellite
- **Texture:** ❌ none. Best Voyager 2 imagery is **43 km/px** — enough to
  establish size and albedo, nothing more.
- **Normal source:** none.
- **Recommendation:** do not pursue. A neutral placeholder sphere is the honest
  representation.

---

## The Pluto system

### Pluto — SPICE `999` — dwarf planet
- **Texture:** New Horizons MVIC global colour mosaic, PIA11707 (NASA
  Photojournal), at 2K — `partial`. It replaced the USGS 1K grayscale LORRI
  mosaic. It's centred on Sputnik Planitia (180°), so it's rolled half a turn
  on fetch; it matches the USGS mosaic best there (r = 0.955), and the heart
  lands at 175°E (`test_landmarks.py`). Black south of about 30°S, never seen
  in daylight.
- **Normal source:** matching USGS global DEM, 300 m/px ✅ **shipped**
  (`pluto_1k_normal.png`)
- **Caveat:** the DEM explicitly covers only the hemisphere visible at closest
  approach (the rest is flat); the far side is coarse approach-only imagery.

### Charon — SPICE `901` — satellite
**The single highest-value body currently missing.** New Horizons mapped it
alongside Pluto, and USGS publishes both products with live download links.

- **Texture:** USGS New Horizons global mosaic, 300 m/px — `partial`
- **Normal source:** matching USGS global DEM, 300 m/px ✅ **shipped**
  (`charon_1k_normal.png`)
- **Caveat:** anti-encounter hemisphere is lower resolution.

### Nix `902`, Hydra `903`, Kerberos `904`, Styx `905` — satellites
Small, irregular, and seen only in discrete frames from one flyby. Kerberos is
bilobate (~8 km + ~5 km lobes); Styx is essentially unresolved.

- **Texture:** ❌ no global mosaics exist.
- **Normal source:** shape models exist in the literature (Weaver et al. 2016),
  but no verified public download was found — would require the PDS Small Body
  Mapping Tool or the paper's supplementary data.

---

## Barycenters

Ten barycenters are tracked (`SPICE 0`–`9`): the Solar System Barycenter plus
one per planetary system. These are **not physical objects** — they are the
centre of mass a system orbits about, a point in empty space.

They are deliberately rendered as **wireframe reference spheres**
(`components/BarycenterModel.jsx`) rather than solid bodies, precisely because
there is nothing there to see. They have no textures and never will.

They matter enormously for motion, though: a moon does not orbit its planet's
*centre*, it orbits their common barycenter. Getting that right is one of the
open items from the original project README.

---

## Sourcing and licensing

The processed images (`assets/static/images`, with their level-of-detail
variants) **are committed** (#30), so a fresh clone renders without reaching a
dozen external sources, some of which rename or move files. Unlike SPICE
kernels they're small (about 38 MB). `SHA256SUMS` beside them records the
committed bytes (`cd assets/static/images && sha256sum -c SHA256SUMS`), and
the texture tool (`tools/textures/fetch.py`) is the rebuild path: it rewrites
the list on every run, `--verify` checks the images against it, and
`--check-sources` re-fetches to a scratch folder to show whether a source
still serves the same files. Provenance for each is recorded in the `textures`
table (`source`, `source_url`, `license`, `attribution`, `resolution`,
`fidelity`) and in the manifest.

**USGS Astrogeology / Astropedia** — <https://astrogeology.usgs.gov/search>
The authoritative source going forward. Mission-derived, public domain, stable,
citable. Products are GeoTIFF and often very large (Pluto's DEM is ~591 MB), so
they require conversion and downscaling before a browser can use them.
Io, Europa, Ganymede, Callisto, Titan, Charon and Phobos are fetched from the full
GeoTIFFs and area-averaged to 2K; they used to come from USGS's 1K JPEG
previews of the same products (each new map matches its predecessor best at
0° shift, r ≥ 0.986; Io 0.857, whose colour merge also folds in Voyager
data). Europa, Callisto, Charon and Phobos are grayscale, and their files
are now named so (`*_2k_gray.jpg`).

> Note: `astrogeology.usgs.gov` rejects unrecognised user agents with HTTP 403.
> The fetch script sends a browser user-agent.

**Solar System Scope** — <https://www.solarsystemscope.com/textures/>
CC BY 4.0 (use, adapt, share, even commercially — **attribution required**).
The practical source for the Sun and the four gas/ice giants, which USGS does
not map. Their own site blocks direct scripted downloads (HTTP 403), so the
fetch script pulls the identical files from their Wikimedia Commons mirror.

**JHT's Planetary Pixel Emporium** — <https://planetpixelemporium.com/>
Almost certainly the original source of this project's moon textures — the
irregular dimensions in the legacy filenames (`1440x720`, `1800x900`,
`1024x512`) match its style. As of this writing the domain does not resolve.
It is not the source of truth going forward, but may be worth revisiting if it
returns and its maps prove better than the USGS equivalents.

---

## Known gaps, in priority order

1. **The rings' shadow on Saturn**: the rings are drawn and shadowed by the
   planet, but don't yet shadow it. Uranus' and Neptune's faint rings aren't
   drawn.
2. **Titan** — no public-domain colour surface map; RADAR topography is a 269 MB
   archive, mostly interpolated.
3. **Uranian relief** — Schenk's stereo DEMs aren't released.
4. **Thebe, Adrastea, Metis, Nix, Hydra, Kerberos, Styx, Nereid and the
   co-orbitals** — no real imagery exists; they stay plain spheres.
