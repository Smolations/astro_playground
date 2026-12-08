"""Texture manifest: what to fetch, from where, and how honest it is.

Every entry carries provenance mirroring the `textures` table columns
(source / source_url / license / attribution / fidelity / resolution) so the
database and the files on disk can never disagree about what a texture is.

fidelity:
    real      - imagery-derived global mosaic, substantially complete
    partial   - real mission data, incomplete coverage or interpolated fill
    synthetic - artistic/procedural composite, not measured surface data

kind:      color | normal | emissive | specular | clouds | rings
from_dem:  when true, the URL is an elevation raster and the tool DERIVES a
           normal map from it (numeric gradient transform, not a conversion).
           The DEM entries also carry radius_km (for physical slopes),
           strength (the baked relief exaggeration), and optionally
           height_scale (to metres) and raw (a headerless PDS raster's shape).
center_lon: 180 when the source map's centre is lon 180 (left edge 0E), as
           many USGS and PDS products are; the fetch rolls it by half so the
           texture centre is lon 0, which the app expects. Omitted = 0.

See BODIES.md for the full per-body rationale.
"""

# --- Solar System Scope, CC BY 4.0 -----------------------------------------
# Their own site blocks scripted downloads (HTTP 403), so we pull the identical
# files from Wikimedia Commons' upload host, which has no hotlink protection.
_SSS = "Solar System Scope (via Wikimedia Commons)"
_SSS_URL = "https://www.solarsystemscope.com/textures/"
_SSS_LICENSE = "CC BY 4.0"
_SSS_ATTRIB = "Solar System Scope / INOVE"

# --- USGS Astrogeology ------------------------------------------------------
# Public domain, mission-derived. The full GeoTIFFs are impractical to fetch
# (the Moon mosaic is 5.7 GB, its DEM 8.1 GB, Venus' SAR mosaic 117 GB), so we
# use the published 1024px equirectangular previews, which are real data at a
# resolution appropriate for a WebGL sphere. Full-resolution URLs are recorded
# in HIRES below for anyone who wants to re-derive at higher quality.
_USGS = "USGS Astrogeology (Astropedia)"
_USGS_URL = "https://astrogeology.usgs.gov/search"
_USGS_LICENSE = "Public Domain (USGS/NASA)"


def _sss(body, spice_id, path, out, fidelity, kind="color",
         max_width=2048, from_dem=False):
    return {
        "body": body, "spice_id": spice_id, "kind": kind, "out": out,
        "url": f"https://upload.wikimedia.org/wikipedia/commons/{path}",
        "source": _SSS, "source_url": _SSS_URL,
        "license": _SSS_LICENSE, "attribution": _SSS_ATTRIB,
        "fidelity": fidelity, "max_width": max_width, "from_dem": from_dem,
    }


def _usgs(body, spice_id, url, out, fidelity, mission, kind="color",
          max_width=2048, from_dem=False, **extra):
    return {
        "body": body, "spice_id": spice_id, "kind": kind, "out": out,
        "url": url, "source": f"{_USGS} — {mission}", "source_url": _USGS_URL,
        "license": _USGS_LICENSE, "attribution": f"NASA / USGS ({mission})",
        "fidelity": fidelity, "max_width": max_width, "from_dem": from_dem,
        **extra,
    }


def _dem(body, spice_id, url, out, mission, radius_km, strength,
         fidelity="real", max_width=2048, source=None, source_url=None,
         attribution=None, **extra):
    """A normal map derived from a public-domain elevation model. USGS unless
    `source` says otherwise."""
    return {
        "body": body, "spice_id": spice_id, "kind": "normal", "out": out,
        "url": url, "source": source or f"{_USGS} — {mission}",
        "source_url": source_url or _USGS_URL, "license": _USGS_LICENSE,
        "attribution": attribution or f"NASA / USGS ({mission})",
        "fidelity": fidelity, "max_width": max_width, "from_dem": True,
        "radius_km": radius_km, "strength": strength, **extra,
    }


_MOSAIC = "https://planetarymaps.usgs.gov/mosaic"
_SPC_COLLECTIONS = "satellite-{}.cassini.shape-models-maps"


# --- NASA/Cassini enhanced-colour maps, public domain (NASA Photojournal) ---
# Paul Schenk's 2014 global colour mosaics of the mid-size icy moons (Cassini
# ISS, PIA18434-18439). These are ENHANCED colour (IR-GRN-UV composites that
# exaggerate real compositional differences — the moons are near-neutral gray to
# the eye), not true colour. NASA work, public domain. The originals (2-10 MB,
# up to 14134x7067) come from NASA's own asset host; the Wikimedia Commons
# copies used before are the same images (r = 0.9997) and rate-limit fetches.
# We downsample to 2k on fetch.
# They're centred on 180 (rolled on fetch). Matched against the independent
# SPC/USGS relief, Dione, Rhea and Tethys line up at exactly 180 and not at 0;
# Herschel on Mimas, Odysseus on Tethys and Iapetus' dark leading side
# (Cassini Regio) land right only after the roll (test_landmarks.py).
_SCHENK = "NASA Photojournal — NASA/JPL-Caltech/SSI/LPI (Cassini ISS)"
_SCHENK_LICENSE = "Public Domain (NASA)"
_SCHENK_ATTRIB = "NASA / JPL-Caltech / SSI / LPI (enhanced colour, P. Schenk 2014)"


def _schenk(body, spice_id, pia, out):
    return {
        "body": body, "spice_id": spice_id, "kind": "color", "out": out,
        "url": ("https://assets.science.nasa.gov/content/dam/science/psd/photojournal/"
                f"pia/pia18/{pia.lower()}/{pia}.jpg"),
        "source": _SCHENK,
        "source_url": f"https://photojournal.jpl.nasa.gov/catalog/{pia}",
        "license": _SCHENK_LICENSE, "attribution": _SCHENK_ATTRIB,
        "fidelity": "real", "max_width": 2048, "from_dem": False,
        "center_lon": 180,
    }


# --- Voyager 2 maps of the Uranian moons, public domain (NASA 3D Resources) ---
# USGS (Tammy Becker) mosaics from the JPL/Caltech planetary-maps set: grayscale,
# southern hemisphere only (the north was in darkness at the 1986 flyby; it's
# black). The same files are on Wikimedia Commons (PD-USGov-NASA), but Commons
# rate-limits scripted downloads, so they come from NASA's host (byte-identical,
# checked). Longitude 0 at the centre, east to the right: checked on Miranda,
# whose three coronae (Arden 74E, Elsinore 257E, Inverness 326E) only fit
# that way round.
_VGR = "NASA 3D Resources — Caltech/JPL/USGS (Voyager 2)"
_VGR_ATTRIB = "Caltech / JPL / USGS (T. Becker; Voyager 2)"


def _voyager(body, spice_id, out):
    slug = f"uranus---{body.lower()}"
    return {
        "body": body, "spice_id": spice_id, "kind": "color", "out": out,
        "url": ("https://assets.science.nasa.gov/content/dam/science/cds/3d/resources/"
                f"image/{slug}/Uranus%20-%20{body}.jpg"),
        "source": _VGR,
        "source_url": f"https://science.nasa.gov/3d-resources/{slug}/",
        "license": "Public Domain (NASA)", "attribution": _VGR_ATTRIB,
        "fidelity": "partial", "max_width": 1440, "from_dem": False,
    }


# --- Stooke Small Bodies Maps V3.0, NASA PDS Small Bodies Node -------------
# "These maps are in the public domain but should not be used without proper
# credit being given" (the PDS map guide), so the credit is the citation.
# Simple cylindrical, longitude 0 at the centre.
_STOOKE = "NASA PDS Small Bodies Node — Stooke Small Bodies Maps V3.0"
_STOOKE_URL = "https://sbnarchive.psi.edu/pds4/non_mission/small_bodies.stooke.maps/"
_STOOKE_ATTRIB = ("Stooke, P., Stooke Small Bodies Maps V3.0, "
                  "MULTI-SA-MULTI-6-STOOKEMAPS-V3.0, NASA PDS, 2015")


def _stooke(body, spice_id, path, out, fidelity):
    return {
        "body": body, "spice_id": spice_id, "kind": "color", "out": out,
        "url": f"https://sbnarchive.psi.edu/pds4/non_mission/small_bodies.stooke.maps/miscellaneous/{path}",
        "source": _STOOKE, "source_url": _STOOKE_URL,
        "license": "Public Domain (credit required)", "attribution": _STOOKE_ATTRIB,
        "fidelity": fidelity, "max_width": 2048, "from_dem": False,
    }


# --- Cassini stereophotoclinometry (SPC) shape models, NASA PDS ------------
# Gaskell's global radius maps (metres from the centre, 2222x1111, centred on
# 180, east positive), published 2025.
_SPC = "NASA PDS Small Bodies Node — Cassini SPC shape models and maps"
_SPC_ATTRIB = "NASA / PSI (R. Gaskell, Cassini SPC)"


def _spc(body, spice_id, collection, out, radius_km, strength, detrend="ellipsoid",
         fidelity="real", split=False):
    """split: the model comes as an equatorial band (to ±55°) plus north and
    south polar stereographic caps (to ~42°), in data/global/; the fetch
    mosaics them (fetch.mosaic_dem), the band on top."""
    base = f"https://sbnarchive.psi.edu/pds4/cassini/{collection}"
    name = body.lower()
    if split:
        url = f"{base}/data/global/{name}_eqradius_g.tif"
        extra = {"underlay": [f"{base}/data/global/{name}_npradius_g.tif",
                              f"{base}/data/global/{name}_spradius_g.tif"]}
    else:
        url, extra = f"{base}/data/{name}_radius_g.tif", {}
    return _dem(body, spice_id, url, out,
                "Cassini SPC", radius_km, strength, fidelity=fidelity, source=_SPC,
                source_url=f"{base}/", attribution=_SPC_ATTRIB,
                center_lon=180, **({"detrend": detrend} if detrend else {}), **extra)


_CKAN = "https://astrogeology.usgs.gov/ckan/dataset"

# ---------------------------------------------------------------------------
# Tier 1 — Solar System Scope via Commons.
#
# The Sun and gas/ice giants are `synthetic`: no solid surface exists to map,
# and the Uranus texture is explicitly gap-filled with invented terrain.
# ---------------------------------------------------------------------------
TIER1 = [
    _sss("Sol", 10, "c/cb/Solarsystemscope_texture_2k_sun.jpg",
         "sun_2k_color.jpg", "synthetic"),
    _sss("Jupiter", 599, "b/be/Solarsystemscope_texture_2k_jupiter.jpg",
         "jupiter_2k_color.jpg", "synthetic"),
    _sss("Saturn", 699, "e/ea/Solarsystemscope_texture_2k_saturn.jpg",
         "saturn_2k_color.jpg", "synthetic"),
    # Saturn's rings: a radial profile (colour + alpha, inner edge on the
    # left), 2048x125. Its radial scale is calibrated against the real ring
    # edges (C ring inner, B inner, the Cassini Division, A outer): it spans
    # 71,440-140,990 km, and the fit puts the Encke Gap within 7 px of its dip
    # (RINGS in three/lib/rings.js). Commons notes the colours are slightly
    # more saturated than real; `synthetic` like the planet's own map.
    _sss("Saturn", 699, "7/7d/Solarsystemscope_texture_2k_saturn_ring_alpha.png",
         "saturn_rings_2k.png", "synthetic", kind="rings"),
    _sss("Uranus", 799, "9/95/Solarsystemscope_texture_2k_uranus.jpg",
         "uranus_2k_color.jpg", "synthetic"),
    _sss("Neptune", 899, "1/1e/Solarsystemscope_texture_2k_neptune.jpg",
         "neptune_2k_color.jpg", "synthetic"),

    _sss("Mercury", 199, "9/92/Solarsystemscope_texture_2k_mercury.jpg",
         "mercury_2k_color.jpg", "real"),
    _sss("Venus", 299, "4/40/Solarsystemscope_texture_2k_venus_surface.jpg",
         "venus_2k_color.jpg", "real"),
    _sss("Earth", 399, "c/c3/Solarsystemscope_texture_2k_earth_daymap.jpg",
         "earth_daymap_2k_color.jpg", "real"),
    _sss("Luna", 301, "2/26/Solarsystemscope_texture_2k_moon.jpg",
         "moon_2k_color.jpg", "real"),
    _sss("Mars", 499, "4/46/Solarsystemscope_texture_2k_mars.jpg",
         "mars_2k_color.jpg", "real"),

    # Earth's extra maps — the richest multi-map set available for any body,
    # and the first use of the long-empty normal/emissive columns. This one is
    # already a normal map, so it is transcoded, not derived from a DEM.
    _sss("Earth", 399, "5/53/Solarsystemscope_texture_2k_earth_normal_map.tif",
         "earth_2k_normal.png", "real", kind="normal"),
    _sss("Earth", 399, "b/b3/Solarsystemscope_texture_8k_earth_nightmap.jpg",
         "earth_nightmap_2k.jpg", "real", kind="emissive"),
    # #28 item 4. The specular map is an ocean mask (white = water) that drives
    # the sun glint; TIFF, so it's transcoded (losslessly, to PNG). The cloud
    # map is real imagery but a single static snapshot: not the clouds at the
    # time on screen.
    _sss("Earth", 399, "d/db/Solarsystemscope_texture_2k_earth_specular_map.tif",
         "earth_specular_2k.png", "real", kind="specular"),
    _sss("Earth", 399, "e/ed/Solarsystemscope_texture_2k_earth_clouds.jpg",
         "earth_clouds_2k.jpg", "real", kind="clouds"),
]

# ---------------------------------------------------------------------------
# Tier 2 — USGS, for bodies Solar System Scope does not cover.
# Output filenames intentionally match the names already in the database.
# ---------------------------------------------------------------------------
TIER2 = [
    _usgs("Phobos", 401,
          f"{_CKAN}/ca781f2d-0e29-4560-a14e-1b41269c74a9/resource/"
          "6c47165c-4094-4ff5-8a21-065deb4319d6/download/"
          "phobos_me_src_mosaic_global_1024.jpg",
          "phobos_1440x720_gray.jpg", "real", "Mars Express SRC"),
    _usgs("Io", 501,
          f"{_CKAN}/0fc15885-24ee-4d9d-9666-11de0667c10c/resource/"
          "73d4c1f7-8c07-4b28-90ea-f47f7531c5ca/download/full.jpg",
          "io_2k_color.jpg", "real", "Galileo SSI"),
    _usgs("Europa", 502,
          f"{_CKAN}/4080036f-afc5-422e-abe9-1c0c8e4f98ea/resource/"
          "3647e7b3-425e-4dcf-951b-cc4a22fb0129/download/"
          "europa_voyager_galileossi_global_mosaic_500m_1024.jpg",
          "europa_2k_color.jpg", "real", "Voyager / Galileo SSI",
          center_lon=180),
    _usgs("Ganymede", 503,
          f"{_CKAN}/e1422336-3291-4b65-b903-c942d53de073/resource/"
          "eb32abd7-fee2-47d1-9f96-9d7d8824cc3a/download/"
          "ganymede_voyager_galileossi_global_clrmosaic_1024.jpg",
          "ganymede_1024x512_color.jpg", "real", "Voyager / Galileo SSI",
          center_lon=180),
    _usgs("Callisto", 504,
          f"{_CKAN}/a80abd68-7ed9-440e-829a-76376779164f/resource/"
          "ac628525-cb1c-4742-928b-5a0a60f372cd/download/"
          "callisto_voyager_galileossi_global_mosaic_1024.jpg",
          "callisto_1800x900_color.jpg", "real", "Voyager / Galileo SSI",
          center_lon=180),
    # New Horizons MVIC colour, PIA11707 (replaced the USGS 1K grayscale
    # LORRI mosaic). Sputnik Planitia is at the centre: centred on 180 (it
    # matches the USGS mosaic best at a half turn, r = 0.955). Black south of
    # about 30S, never seen in daylight.
    {
        "body": "Pluto", "spice_id": 999, "kind": "color", "out": "pluto_2k_color.jpg",
        "url": "https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia11/pia11707/PIA11707.jpg",
        "source": "NASA Photojournal — NASA/JHUAPL/SwRI (New Horizons MVIC, PIA11707)",
        "source_url": "https://photojournal.jpl.nasa.gov/catalog/PIA11707",
        "license": "Public Domain (NASA)",
        "attribution": "NASA / JHUAPL / SwRI (New Horizons)",
        "fidelity": "partial", "max_width": 2048, "from_dem": False, "center_lon": 180,
    },
]

# ---------------------------------------------------------------------------
# Tier 3 — new bodies, not previously textured in this project.
#
# Charon is the standout: New Horizons produced BOTH a colour mosaic and a
# matching DEM, so it is the one body where we can ship a real, derived normal
# map. The DEM is 154 MB; the fetch downsamples on read.
# ---------------------------------------------------------------------------
TIER3 = [
    _usgs("Charon", 901,
          f"{_CKAN}/93827f6c-8feb-42b6-98e6-b0ce57c7d2c8/resource/"
          "1abf318c-3290-4aa0-932e-a34f32d7f6ad/download/"
          "charon_newhorizons_global_mosaic_300m_jul2017_1024.jpg",
          "charon_1k_color.jpg", "partial", "New Horizons LORRI/MVIC"),
    # Schenk's Voyager 2 colour map, PIA18668 (600 m/px original): the same
    # map as the USGS 1K mosaic it replaced (r = 0.998, lon 0 at the centre),
    # at 2K. Colours "enhanced to bring out contrast but a close approximation
    # to Triton's natural colors" (the caption). The north was in darkness at
    # the 1989 flyby: black above about 20N (61% of the map has data).
    {
        "body": "Triton", "spice_id": 801, "kind": "color", "out": "triton_2k_color.jpg",
        "url": "https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia18/pia18668/PIA18668.jpg",
        "source": "NASA Photojournal — NASA/JPL/LPI (Voyager 2, PIA18668)",
        "source_url": "https://photojournal.jpl.nasa.gov/catalog/PIA18668",
        "license": "Public Domain (NASA)",
        "attribution": "NASA / JPL / LPI (P. Schenk, Voyager 2)",
        "fidelity": "partial", "max_width": 2048, "from_dem": False,
    },
    # Derived normal map from the New Horizons DEM (154 MB GeoTIFF).
    _dem("Charon", 901,
         f"{_MOSAIC}/Charon_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif",
         "charon_1k_normal.png", "New Horizons DEM", radius_km=606.0,
         strength=4.0, fidelity="partial", max_width=1024),
]

# ---------------------------------------------------------------------------
# Tier 5 — relief (#40): normal maps derived from public-domain elevation
# models, for every body that has a global (or near-global) DEM. Each is
# averaged down to the texture's size, so it shows relief at the scale the
# colour map does; `strength` is the baked exaggeration (real slopes at 2k
# texels are a few degrees, invisible at a terminator), and the relief_strength
# setting scales it again at runtime.
# ---------------------------------------------------------------------------
TIER5 = [
    # NASA SVS CGI Moon Kit: LRO LOLA elevation, float km, 16 px/degree.
    _dem("Luna", 301,
         "https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/ldem_16.tif",
         "moon_2k_normal.png", "LRO LOLA", radius_km=1737.4, strength=4.0,
         height_scale=1000.0,
         source="NASA Scientific Visualization Studio — CGI Moon Kit (LRO LOLA)",
         source_url="https://svs.gsfc.nasa.gov/4720",
         attribution="NASA's Scientific Visualization Studio (LRO LOLA)"),
    # MOLA MEGDR, 16 px/degree: headerless big-endian int16 metres, 0-360E.
    _dem("Mars", 499,
         "https://pds-geosciences.wustl.edu/mgs/mgs-m-mola-5-megdr-l3-v1/"
         "mgsl_300x/meg016/megt90n000eb.img",
         "mars_2k_normal.png", "MGS MOLA", radius_km=3389.5, strength=4.0,
         raw={"width": 5760, "height": 2880, "dtype": ">i2"}, center_lon=180,
         source="NASA PDS Geosciences Node — MGS MOLA MEGDR",
         source_url="https://pds-geosciences.wustl.edu/missions/mgs/megdr.html",
         attribution="NASA / GSFC (MGS MOLA)"),
    _dem("Venus", 299,
         f"{_MOSAIC}/Venus_Magellan_Topography_Global_4641m_v02.tif",
         "venus_2k_normal.png", "Magellan altimetry", radius_km=6051.8,
         strength=8.0),
    # 506 MB: the fetch streams it, averaging down on read.
    _dem("Mercury", 199,
         f"{_MOSAIC}/Mercury_Messenger_USGS_DEM_Global_665m_v2.tif",
         "mercury_2k_normal.png", "MESSENGER", radius_km=2439.4, strength=6.0,
         center_lon=180),
    # 591 MB, encounter hemisphere only (the rest is no-data, drawn flat).
    _dem("Pluto", 999,
         f"{_MOSAIC}/Pluto_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif",
         "pluto_1k_normal.png", "New Horizons DEM", radius_km=1188.3,
         strength=4.0, fidelity="partial", max_width=1024, center_lon=180),
    # Phobos is lumpy: its DEM's relief is a fair part of its 11 km radius,
    # so the normals carry its shape on our sphere. No exaggeration.
    _dem("Phobos", 401,
         f"{_MOSAIC}/Phobos_ME_HRSC_DEM_Global_2ppd.tif",
         "phobos_normal.png", "Mars Express HRSC", radius_km=11.08,
         strength=1.0),
]

# ---------------------------------------------------------------------------
# Tier 4 — Saturn's major moons.
#
# The six mid-size icy moons get NASA public-domain ENHANCED-colour global
# mosaics (Schenk 2014, via Commons) — richer than the clear-filter grayscale
# USGS holds, and colour is the only route that covers Mimas at all (USGS has no
# Mimas photomosaic). Titan has NO public-domain colour surface map, so it keeps
# the USGS grayscale 938 nm ISS mosaic (`partial` — coarse, haze-limited).
# Hyperion, Phoebe and the five small co-orbitals have no global map (see
# UNOBTAINABLE) and stay untextured.
# ---------------------------------------------------------------------------
TIER4 = [
    _schenk("Mimas", 601, "PIA18437", "mimas_2k_color.jpg"),
    _schenk("Enceladus", 602, "PIA18435", "enceladus_2k_color.jpg"),
    _schenk("Tethys", 603, "PIA18439", "tethys_2k_color.jpg"),
    _schenk("Dione", 604, "PIA18434", "dione_2k_color.jpg"),
    _schenk("Rhea", 605, "PIA18438", "rhea_2k_color.jpg"),
    _schenk("Iapetus", 608, "PIA18436", "iapetus_2k_color.jpg"),

    # Titan: no PD colour surface map exists — keep the grayscale 938 nm mosaic.
    _usgs("Titan", 606,
          f"{_CKAN}/8ee17e4e-26c6-4e22-9c23-bc9a4c7ed35e/resource/"
          "c3f3006c-3174-4716-920f-44f5dc749a4a/download/"
          "titan_iss_p19658_mosaic_global_1024.jpg",
          "titan_1k_grayscale.jpg", "partial", "Cassini ISS",
          center_lon=180),
]

# ---------------------------------------------------------------------------
# Tier 6 — bodies that were blank spheres (the map hunt after #40).
#
# The five Uranian moons (Voyager 2, southern hemispheres), Deimos (a real
# Viking + MRO photomosaic), Phoebe (Cassini), and Amalthea and Hyperion,
# whose only global maps are Stooke's hand-drawn shaded relief: `synthetic`,
# with shading baked in from one light direction. Plus relief for the Saturn
# moons with global shape models.
# ---------------------------------------------------------------------------
TIER6 = [
    _voyager("Miranda", 705, "miranda_1440x720_gray.jpg"),
    _voyager("Ariel", 701, "ariel_1440x720_gray.jpg"),
    _voyager("Umbriel", 702, "umbriel_1440x720_gray.jpg"),
    _voyager("Titania", 703, "titania_1440x720_gray.jpg"),
    _voyager("Oberon", 704, "oberon_1440x720_gray.jpg"),

    _stooke("Deimos", 402, "m2deimos/deimos_cyl_viking_mro.jpg", "deimos_2k_gray.jpg", "real"),
    _stooke("Amalthea", 505, "j5amalthea/amalcyl.jpg", "amalthea_2k_relief.jpg", "synthetic"),
    _stooke("Hyperion", 607, "s7hyperion/hyrelcyl.jpg", "hyperion_800x400_relief.jpg", "synthetic"),

    # PIA07775, the June 2004 flyby: lon 0 at the centre (cross-correlated
    # against the SPC albedo map, which is centred on 180). Black = no data.
    {
        "body": "Phoebe", "spice_id": 609, "kind": "color", "out": "phoebe_2k_gray.jpg",
        "url": "https://upload.wikimedia.org/wikipedia/commons/d/d0/Phoebe_map_PIA07775_cropped.jpg",
        "source": "Wikimedia Commons — NASA/JPL/SSI (Cassini ISS, PIA07775)",
        "source_url": "https://commons.wikimedia.org/wiki/File:Phoebe_map_PIA07775_cropped.jpg",
        "license": "Public Domain (NASA)",
        "attribution": "NASA / JPL / Space Science Institute (Cassini ISS)",
        "fidelity": "partial", "max_width": 2048, "from_dem": False,
    },

    _spc("Mimas", 601, _SPC_COLLECTIONS.format("mimas"), "mimas_2k_normal.png",
         radius_km=198.2, strength=1.2),
    _spc("Rhea", 605, _SPC_COLLECTIONS.format("rhea"), "rhea_2k_normal.png",
         radius_km=763.5, strength=1.5),
    # Split into a band and polar caps, mosaicked on fetch.
    _spc("Tethys", 603, _SPC_COLLECTIONS.format("tethys"), "tethys_2k_normal.png",
         radius_km=531.0, strength=1.5, split=True),
    _spc("Dione", 604, _SPC_COLLECTIONS.format("dione"), "dione_2k_normal.png",
         radius_km=561.4, strength=1.5, split=True),
    # The SPC models resolve ~0.5 km, far finer than the Moon's 2K map, so
    # they need little exaggeration. Phoebe is irregular: keep its shape in
    # the normals, as with Phobos. (Its fidelity is the row's: the colour map
    # is partial.)
    _spc("Phoebe", 609, _SPC_COLLECTIONS.format("phoebe") + "_V1_0", "phoebe_2k_normal.png",
         radius_km=106.5, strength=1.0, detrend=None, fidelity="partial"),
    # USGS (Bland et al. 2019): heights in metres, centred on 180, 92% coverage.
    _dem("Enceladus", 602,
         f"{_MOSAIC}/Enceladus/enceladus_cassini_iss_shapemodel_bland_2019/"
         "enceladus_2019pm_topography.tif",
         "enceladus_normal.png", "Cassini ISS shape model (Bland 2019)",
         radius_km=252.1, strength=2.5, center_lon=180),
]

# ---------------------------------------------------------------------------
# Full-resolution USGS sources, recorded but NOT fetched by default — these
# are hundreds of MB to multiple GB. Use --tier hires deliberately.
# ---------------------------------------------------------------------------
HIRES_NOTES = {
    "mercury_color": "https://planetarymaps.usgs.gov/mosaic/Mercury_MESSENGER_ClrMosaic_global_665m_v3.tif (761 MB)",
    "mercury_dem": "https://planetarymaps.usgs.gov/mosaic/Mercury_Messenger_USGS_DEM_Global_665m_v2.tif (506 MB)",
    "venus_dem": "https://planetarymaps.usgs.gov/mosaic/Venus_Magellan_Topography_Global_4641m_v02.tif (64 MB)",
    "moon_color": "https://planetarymaps.usgs.gov/mosaic/Lunar_LRO_LROC-WAC_Mosaic_global_100m_June2013.tif (5.7 GB)",
    "moon_dem": "https://planetarymaps.usgs.gov/mosaic/Lunar_LRO_LOLA_Global_LDEM_118m_Mar2014.tif (8.1 GB)",
    "mars_color": "https://planetarymaps.usgs.gov/mosaic/Mars_Viking_ClrMosaic_global_925m.tif (761 MB)",
    "mars_dem": "https://planetarymaps.usgs.gov/mosaic/Mars_MGS_MOLA_DEM_mosaic_global_463m.tif (2.0 GB)",
    "io_color": "https://planetarymaps.usgs.gov/mosaic/Io_Galileo_SSI_Global_Mosaic_ClrMerge_1km.tif (188 MB)",
    "europa_color": "https://planetarymaps.usgs.gov/mosaic/Europa_Voyager_GalileoSSI_global_mosaic_500m.tif (184 MB)",
    "ganymede_color": "https://planetarymaps.usgs.gov/mosaic/Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m.tif (190 MB)",
    "callisto_color": "https://planetarymaps.usgs.gov/mosaic/Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif (109 MB)",
    "triton_color": "https://planetarymaps.usgs.gov/mosaic/Triton_Voyager2_ClrMosaic_GlobalFill_600m.tif (286 MB)",
    "pluto_color": "https://planetarymaps.usgs.gov/mosaic/Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif (295 MB)",
    "pluto_dem": "https://planetarymaps.usgs.gov/mosaic/Pluto_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif (591 MB)",
    "charon_color": "https://planetarymaps.usgs.gov/mosaic/Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif (77 MB)",
    # Venus' 75 m SAR mosaic is 117 GB. Deliberately not listed as fetchable.
}

# Bodies with NO obtainable raster, documented so nobody re-researches them:
#   Thebe, Adrastea, Metis, Nereid, Kerberos, Styx - never resolved well
#     enough for a global map.
#   Nix, Hydra - only hobbyist "manual projection" maps (CC BY-SA, Askaniy),
#     not mission products; not used.
#   Helene, Telesto, Calypso, Methone, Polydeuces - tiny co-orbitals, no map.
# (The Uranian moons, Deimos, Amalthea, Hyperion and Phoebe were listed here
# until the TIER6 hunt; USGS's own Uranian products are a PDF airbrush map
# (I-1920) and unreleased stereo topography.)
# No global DEM exists for Ganymede, Europa, Callisto, Triton or Iapetus.
# Titan's is a 269 MB RADAR archive: not yet wired.
UNOBTAINABLE = [
    "Thebe", "Adrastea", "Metis", "Nereid", "Nix", "Hydra", "Kerberos", "Styx",
    "Helene", "Telesto", "Calypso", "Methone", "Polydeuces",
]


def all_entries():
    return TIER1 + TIER2 + TIER3 + TIER4 + TIER5 + TIER6


TIERS = {"1": TIER1, "2": TIER2, "3": TIER3, "4": TIER4, "5": TIER5, "6": TIER6}
