#!/usr/bin/env python3
"""Fetch and process planetary textures into assets/static/images.

The processed images are committed (#30), so a fresh clone renders without
this tool. It is the rebuild path: run it to add or update a map, to recreate
the images from their sources, or to check that the sources still serve the
same files. SHA256SUMS (checksums.py) records the committed bytes; every run
rewrites it, so `git diff` shows what a fetch changed.

Why this needs more than a downloader:
  * USGS ships GeoTIFF. Browsers and three.js cannot decode TIFF at all, so
    every USGS asset must be transcoded to JPEG/PNG.
  * USGS files are huge (Pluto's DEM is ~591 MB). WebGL caps texture sizes and
    we are not shipping that to a browser, so everything is downsampled.
  * A normal map is not a format conversion. It is computed from a DEM's
    elevation gradients, which is why numpy is in the tooling image.

Usage (from the repo root, via the tooling container):
    docker compose run --rm textures                 # everything
    docker compose run --rm textures --tier 1        # one tier
    docker compose run --rm textures --only Charon Triton
    docker compose run --rm textures --list          # show plan, fetch nothing
    docker compose run --rm textures --force         # re-fetch existing
    docker compose run --rm textures --variants      # only (re)build LoD variants
    docker compose run --rm textures --verify        # images on disk == SHA256SUMS?
    docker compose run --rm textures --check-sources --only Earth
                                                     # re-fetch to scratch, compare

Every fetch ends by generating the level-of-detail variants (variants.py) and
rewriting SHA256SUMS.
"""

import argparse
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import checksums  # noqa: E402
import manifest  # noqa: E402
import variants  # noqa: E402

OUT_DIR = os.path.join("assets", "static", "images")

# astrogeology.usgs.gov 403s unknown agents; Commons rate-limits aggressively.
UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
)
THROTTLE_SECONDS = 1.5


def log(msg):
    print(msg, flush=True)


def download(url, dest, attempts=4):
    """Stream a URL to dest with a browser UA. Returns True on success.

    Wikimedia rate-limits bursts with HTTP 429 and USGS occasionally 503s;
    both are transient, so retry those with exponential backoff rather than
    failing the whole run.
    """
    import requests

    retryable = {429, 500, 502, 503, 504}

    for attempt in range(1, attempts + 1):
        try:
            with requests.get(url, headers={"User-Agent": UA}, stream=True,
                              timeout=(30, 600), allow_redirects=True) as r:
                if r.status_code in retryable and attempt < attempts:
                    # Honour Retry-After when the server sends one.
                    wait = int(r.headers.get("Retry-After") or 0) or 5 * 2 ** (attempt - 1)
                    log(f"    http {r.status_code}, retrying in {wait}s "
                        f"({attempt}/{attempts - 1})")
                    time.sleep(wait)
                    continue
                if r.status_code != 200:
                    log(f"    ERROR http {r.status_code}")
                    return False
                tmp = dest + ".part"
                with open(tmp, "wb") as fh:
                    for chunk in r.iter_content(chunk_size=1 << 20):
                        fh.write(chunk)
                os.replace(tmp, dest)
            return True
        except Exception as exc:  # network, timeout, disk
            if attempt < attempts:
                wait = 5 * 2 ** (attempt - 1)
                log(f"    {type(exc).__name__}, retrying in {wait}s")
                time.sleep(wait)
                continue
            log(f"    ERROR {type(exc).__name__}: {exc}")
            return False
    return False


def is_geotiff(path):
    return path.lower().endswith((".tif", ".tiff"))


def to_jpeg(src, dest, max_width, recentre=False):
    """Transcode/downsample to JPEG. GDAL for GeoTIFF, Pillow otherwise.
    recentre: the source is centred on 180 degrees; roll it to centre on 0."""
    if is_geotiff(src):
        # GDAL reads tiled/16-bit/huge rasters that Pillow chokes on. It
        # area-averages down to max_width (its default is nearest neighbour,
        # which aliases), stretching to 8 bits only when the source isn't
        # 8-bit already (a stretch would shift an 8-bit map's colours). Pillow
        # then rolls and encodes the small result.
        from osgeo import gdal
        gdal.UseExceptions()
        ds = gdal.Open(src)  # keep the dataset alive while reading its band
        byte = ds.GetRasterBand(1).DataType == gdal.GDT_Byte
        ds = None
        small = dest + ".small.png"
        cmd = ["gdal_translate", "-q", "-of", "PNG", "-outsize", str(max_width), "0", "-r", "average"]
        cmd += [] if byte else ["-scale", "-ot", "Byte"]
        res = subprocess.run(cmd + [src, small], capture_output=True, text=True)
        if res.returncode != 0:
            log(f"    ERROR gdal_translate: {res.stderr.strip()[:300]}")
            return False
        try:
            return to_jpeg(small, dest, max_width, recentre)
        finally:
            for junk in (small, small + ".aux.xml"):
                if os.path.exists(junk):
                    os.remove(junk)

    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None  # these are legitimately enormous
    with Image.open(src) as im:
        im = im.convert("RGB")  # JPEG has no alpha
        if im.width > max_width:
            height = round(im.height * max_width / im.width)
            im = im.resize((max_width, height), Image.LANCZOS)
        if recentre:
            im = roll_half(im)
        im.save(dest, "JPEG", quality=90)
    return True


def to_png(src, dest, max_width, recentre=False):
    """Lossless transcode/downsample. Used for normal maps, where JPEG
    compression artifacts would corrupt the encoded vectors."""
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None
    with Image.open(src) as im:
        # Keep an alpha channel (a ring profile's transparency).
        im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
        if im.width > max_width:
            height = round(im.height * max_width / im.width)
            im = im.resize((max_width, height), Image.LANCZOS)
        if recentre:
            im = roll_half(im)
        im.save(dest, "PNG", optimize=True)
    return True


def roll_half(im):
    """Shift an equirectangular image by half its width: turns a map centred
    on 180 degrees (left edge at 0 E, as many USGS and PDS products are) into
    one centred on 0, which is what the app expects (texture centre = lon 0)."""
    from PIL import Image
    w, h = im.size
    out = Image.new(im.mode, (w, h))
    half = w // 2
    out.paste(im.crop((half, 0, w, h)), (0, 0))
    out.paste(im.crop((0, 0, half, h)), (w - half, 0))
    return out


def read_dem(src, width, raw=None):
    """Heights in metres at `width` x width/2 (or the DEM's own size if
    smaller), area-averaged so the downsample doesn't alias, plus a validity
    mask (False where the DEM has no data).

    raw: for a headerless PDS raster, {"width", "height", "dtype"} (e.g. the
    MOLA MEGDR, big-endian int16). Otherwise GDAL reads it, applying the
    band's scale and offset. `height_scale` in the manifest converts other
    units (the CGI Moon Kit is in km)."""
    import numpy as np

    if raw:
        full = np.fromfile(src, dtype=raw["dtype"]).reshape(raw["height"], raw["width"]).astype("float64")
        w = min(width, raw["width"])
        h = round(raw["height"] * w / raw["width"])
        # Area average (box filter) to any size, not just integer factors.
        from PIL import Image
        heights = np.asarray(Image.fromarray(full.astype("float32"), "F").resize((w, h), Image.BOX), "float64")
        return heights, np.ones(heights.shape, bool)

    from osgeo import gdal
    ds = gdal.Open(src)
    if ds is None:
        raise RuntimeError("gdal could not open DEM")
    band = ds.GetRasterBand(1)
    w = min(width, ds.RasterXSize)
    h = max(1, round(ds.RasterYSize * w / ds.RasterXSize))
    nodata = band.GetNoDataValue()
    data = band.ReadAsArray().astype("float64") if ds.RasterXSize <= w else None
    if data is None:
        # Average per output texel; nodata texels are excluded via a mask
        # read the same way (fraction of valid source pixels).
        mask_band = band.GetMaskBand()
        heights = band.ReadAsArray(buf_xsize=w, buf_ysize=h, resample_alg=gdal.GRIORA_Average).astype("float64")
        cover = mask_band.ReadAsArray(buf_xsize=w, buf_ysize=h, resample_alg=gdal.GRIORA_Average).astype("float64")
        valid = cover > 254  # every source pixel under the texel has data
    else:
        heights = data
        valid = np.ones(heights.shape, bool) if nodata is None else heights != nodata
    scale = band.GetScale() or 1.0
    offset = band.GetOffset() or 0.0
    heights = heights * scale + offset
    return heights, valid


def mosaic_dem(paths, dest):
    """One global equirectangular DEM from several tiles, e.g. an SPC
    equatorial band and its polar stereographic caps. The output is in the
    LAST tile's projection and pixel size, extended to the whole globe; tiles
    are drawn in order, so later ones win where they overlap (put the best
    one last). Gaps stay no-data."""
    from osgeo import gdal, osr

    gdal.UseExceptions()
    top = gdal.Open(paths[-1])
    srs = osr.SpatialReference(wkt=top.GetProjection())
    r = srs.GetSemiMajor()
    gt = top.GetGeoTransform()
    nodata = -3.4028227e38
    out = gdal.Warp(
        dest, list(paths), format="GTiff", dstSRS=top.GetProjection(),
        outputBounds=(-math.pi * r, -math.pi / 2 * r, math.pi * r, math.pi / 2 * r),
        xRes=gt[1], yRes=abs(gt[5]), resampleAlg="bilinear",
        dstNodata=nodata, outputType=gdal.GDT_Float32,
    )
    if out is None:
        raise RuntimeError("gdal could not mosaic the DEM tiles")
    out.FlushCache()
    return dest


def normals_from_heights(heights, valid, radius_m, strength=1.0):
    """Tangent-space normal map (uint8 RGB) of an equirectangular height field
    (rows north to south, columns west to east, lon wrapping), in the OpenGL
    convention three.js uses: red = east, green = north, blue = up.

    Slopes are physical (metres per metre, from the body's radius, with the
    east-west spacing shrinking by cos(latitude)), times `strength`, the
    exaggeration that makes relief read at texture scale. Texels without data,
    and their neighbours, are flat, so a coverage edge isn't drawn as a cliff."""
    import numpy as np

    h, w = heights.shape
    filled = np.where(valid, heights, 0.0)
    lat = (0.5 - (np.arange(h) + 0.5) / h) * np.pi
    coslat = np.maximum(np.cos(lat), 0.05)[:, None]
    dx = 2 * np.pi * radius_m / w * coslat  # metres per texel, east
    dy = np.pi * radius_m / h               # metres per texel, north

    # East-west differences span about as much ground as north-south ones:
    # near a pole a texel is a sliver, so differencing neighbours there would
    # amplify DEM noise into streaks. Each row steps k texels, k ~ 1/cos(lat).
    dz_east = np.empty_like(filled)
    for row in range(h):
        k = int(min(max(1, round(1 / coslat[row, 0])), w // 8))
        line = filled[row]
        dz_east[row] = (np.roll(line, -k) - np.roll(line, k)) / (2 * k * dx[row, 0])
    north = np.vstack([filled[:1], filled[:-1]])   # the row above (north)
    south = np.vstack([filled[1:], filled[-1:]])   # the row below (south)
    dz_north = (north - south) / (2 * dy)

    ok = valid.copy()
    for shift in (1, -1):
        ok &= np.roll(valid, shift, axis=0)
    for row in range(h):  # the same k as above: a gradient touching no-data is flat
        k = int(min(max(1, round(1 / coslat[row, 0])), w // 8))
        ok[row] &= np.roll(valid[row], k) & np.roll(valid[row], -k)
    dz_east = np.where(ok, dz_east, 0.0) * strength
    dz_north = np.where(ok, dz_north, 0.0) * strength

    n = np.stack([-dz_east, -dz_north, np.ones_like(dz_east)], axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return ((n * 0.5 + 0.5) * 255).round().clip(0, 255).astype("uint8")


def ellipsoid_fit(heights, valid):
    """The best-fit triaxial ellipsoid (axes along the map's x, y and pole)
    of a radius map, sampled on the same grid. Subtracting it leaves the
    terrain: a round moon's mesh is a sphere, so its bulk shape mustn't be
    painted on as shading. Linear least squares in 1/r^2."""
    import numpy as np

    h, w = heights.shape
    lat = (0.5 - (np.arange(h) + 0.5) / h) * np.pi
    lon = ((np.arange(w) + 0.5) / w) * 2 * np.pi
    lon, lat = np.meshgrid(lon, lat)
    cols = np.stack([(np.cos(lat) * np.cos(lon)) ** 2,
                     (np.cos(lat) * np.sin(lon)) ** 2,
                     np.sin(lat) ** 2], axis=-1)
    ok = valid & (heights > 0)
    coef, *_ = np.linalg.lstsq(cols[ok], 1.0 / heights[ok] ** 2, rcond=None)
    return 1.0 / np.sqrt(cols @ coef)


def dem_to_normal_map(src, dest, entry):
    """Derive a normal map from a DEM (a numeric gradient transform, not a
    format conversion). See normals_from_heights for the convention."""
    import numpy as np
    from PIL import Image

    try:
        heights, valid = read_dem(src, entry.get("max_width", 2048), entry.get("raw"))
    except RuntimeError as exc:
        log(f"    ERROR {exc}")
        return False
    heights = heights * entry.get("height_scale", 1.0)
    if entry.get("detrend") == "ellipsoid":
        heights = np.where(valid, heights - ellipsoid_fit(heights, valid), 0.0)
    if valid.any():
        lo, hi = heights[valid].min(), heights[valid].max()
        log(f"    dem    {heights.shape[1]}x{heights.shape[0]}, {valid.mean():.0%} with data, "
            f"heights {lo:.0f}..{hi:.0f} m")
    rgb = normals_from_heights(heights, valid, entry["radius_km"] * 1000.0, entry.get("strength", 1.0))
    im = Image.fromarray(rgb, mode="RGB")
    if entry.get("center_lon") == 180:
        im = roll_half(im)
    im.save(dest, "PNG", optimize=True)
    return True


def process(entry, force=False, out_dir=OUT_DIR):
    out_path = os.path.join(out_dir, entry["out"])
    if os.path.exists(out_path) and not force:
        log(f"  exists   {entry['out']}")
        return "skipped"

    os.makedirs(out_dir, exist_ok=True)
    url = entry["url"]
    max_width = entry.get("max_width", 2048)

    log(f"  fetch    {entry['body']}: {entry['out']}")
    log(f"           {url}")

    raw_ext = os.path.splitext(url.split("?")[0])[1] or ".bin"
    raw_path = os.path.join(out_dir, f".raw_{entry['out']}{raw_ext}")

    if not download(url, raw_path):
        return "failed"

    # Tiles drawn under the main one (a DEM split into a band and polar
    # caps): download them and mosaic everything into one global raster.
    extra = []
    for i, part in enumerate(entry.get("underlay", [])):
        log(f"           + {part}")
        part_path = os.path.join(out_dir, f".raw_{entry['out']}.part{i}{os.path.splitext(part)[1]}")
        extra.append(part_path)
        if not download(part, part_path):
            for path in [raw_path] + extra:
                if os.path.exists(path):
                    os.remove(path)
            return "failed"
    if extra:
        mosaic = os.path.join(out_dir, f".raw_{entry['out']}.mosaic.tif")
        try:
            mosaic_dem(extra + [raw_path], mosaic)
        except RuntimeError as exc:
            log(f"    ERROR {exc}")
            os.remove(raw_path)
            return "failed"
        finally:
            for path in extra:
                os.remove(path)
        os.replace(mosaic, raw_path)

    try:
        recentre = entry.get("center_lon") == 180
        if entry.get("from_dem"):
            # Elevation raster -> derived normal map (numeric transform).
            ok = dem_to_normal_map(raw_path, out_path, entry)
        elif out_path.lower().endswith(".png"):
            # Already a normal map (or other data map): transcode losslessly.
            # JPEG artifacts corrupt normals, so these stay PNG.
            ok = to_png(raw_path, out_path, max_width, recentre)
        else:
            ok = to_jpeg(raw_path, out_path, max_width, recentre)
    finally:
        if os.path.exists(raw_path):
            os.remove(raw_path)

    if ok:
        size = os.path.getsize(out_path) / 1024
        log(f"    ok     {entry['out']} ({size:.0f} KB)")
        return "ok"
    return "failed"


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tier", choices=sorted(manifest.TIERS), help="only this tier")
    ap.add_argument("--only", nargs="+", metavar="BODY", help="only these bodies")
    ap.add_argument("--list", action="store_true", help="show plan, fetch nothing")
    ap.add_argument("--force", action="store_true", help="re-fetch existing files")
    ap.add_argument("--variants", action="store_true",
                    help="only (re)build the LoD variants of maps already on disk")
    ap.add_argument("--verify", action="store_true",
                    help="check the images on disk against SHA256SUMS; fetch nothing")
    ap.add_argument("--check-sources", action="store_true",
                    help="re-fetch into a scratch folder and compare with SHA256SUMS")
    args = ap.parse_args()

    if args.verify:
        return verify()

    if args.variants:
        variants.generate(force=args.force, log=log)
        checksums.write(OUT_DIR, log=log)
        return 0

    entries = manifest.TIERS[args.tier] if args.tier else manifest.all_entries()
    if args.only:
        wanted = {b.lower() for b in args.only}
        entries = [e for e in entries if e["body"].lower() in wanted]

    if not entries:
        log("No matching manifest entries.")
        return 0

    if args.check_sources:
        return check_sources(entries)

    if args.list:
        log(f"{len(entries)} entries:")
        for e in entries:
            log(f"  {e['body']:<10} {e['kind']:<6} {e['fidelity']:<9} "
                f"{e['out']:<30} {e['source']}")
        return 0

    results = {"ok": 0, "skipped": 0, "failed": 0}
    failures = []
    for i, entry in enumerate(entries):
        outcome = process(entry, force=args.force)
        results[outcome] += 1
        if outcome == "failed":
            failures.append(entry["out"])
        if outcome != "skipped" and i < len(entries) - 1:
            time.sleep(THROTTLE_SECONDS)  # be a good citizen

    log("")
    log(f"done: {results['ok']} fetched, {results['skipped']} already present, "
        f"{results['failed']} failed")
    if failures:
        log("failed: " + ", ".join(failures))
    log("")
    variants.generate(log=log)
    checksums.write(OUT_DIR, log=log)
    # Missing textures are non-fatal: the renderer degrades to a bland sphere.
    return 0


def report(diff, what):
    """Log a checksums.compare result; True when there are no differences."""
    labels = {"missing": "missing", "changed": "changed", "extra": "not in SHA256SUMS"}
    bad = False
    for key, label in labels.items():
        for rel in diff[key]:
            log(f"  {label:<18} {rel}")
            bad = True
    if not bad:
        log(f"  {what}: all match")
    return not bad


def verify():
    """Images on disk vs the committed SHA256SUMS. Exit 1 on any difference."""
    recorded = checksums.read(OUT_DIR)
    if not recorded:
        log(f"no {checksums.NAME} in {OUT_DIR}")
        return 1
    log(f"verifying {len(recorded)} images against {checksums.NAME}")
    ok = report(checksums.compare(recorded, checksums.compute(OUT_DIR)), "images on disk")
    return 0 if ok else 1


def check_sources(entries):
    """Re-fetch `entries` into a scratch folder and compare the processed files
    with SHA256SUMS, without touching the committed images. A "changed" file
    means the source now serves different bytes (or the processing changed);
    a failed fetch means the source moved or is down. Exit 1 on either."""
    recorded = checksums.read(OUT_DIR)
    scratch = tempfile.mkdtemp(prefix="textures-check-")
    try:
        failed = []
        for i, entry in enumerate(entries):
            if process(entry, force=True, out_dir=scratch) == "failed":
                failed.append(entry["out"])
            if i < len(entries) - 1:
                time.sleep(THROTTLE_SECONDS)
        log("")
        log(f"sources: {len(entries) - len(failed)} of {len(entries)} fetched")
        for out in failed:
            log(f"  fetch failed       {out}")
        fetched = checksums.compute(scratch)
        ok = report(checksums.compare(recorded, fetched, paths=[e["out"] for e in entries if e["out"] not in failed]),
                    "re-fetched files")
        return 0 if ok and not failed else 1
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
