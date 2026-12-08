#!/usr/bin/env python3
"""Generate the level-of-detail (LoD) variants of every colour map (#30).

The renderer picks a texture by how big a body is on screen
(assets/js/three/lib/lod.js):

    far   assets/static/images/lod/64/<file>    a 64 px-wide thumbnail
    mid   assets/static/images/lod/512/<file>   512 px wide
    near  assets/static/images/<file>           the full map, plus detail maps

Only colour and cloud maps get variants: they show at every tier. Detail maps
(normal, night lights, specular) are used at the near tier only. Variants are derived from the full maps already on disk, so
this needs no network and works for hand-fetched maps too. A missing variant
isn't fatal: the renderer falls back to the full map.

Runs at the end of every fetch.py run; on its own:
    docker compose run --rm textures --variants
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import manifest  # noqa: E402

IMAGES = os.path.join("assets", "static", "images")
WIDTHS = (64, 512)


def variant_path(out, width):
    return os.path.join(IMAGES, "lod", str(width), out)


def make_variant(src, dest, width):
    from PIL import Image

    with Image.open(src) as im:
        w = min(width, im.width)
        h = max(1, round(im.height * w / im.width))
        small = im.resize((w, h), Image.LANCZOS)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        tmp = dest + ".part"
        if dest.lower().endswith(".png"):
            small.save(tmp, "PNG", optimize=True)
        else:
            small.convert("RGB").save(tmp, "JPEG", quality=88, optimize=True)
        os.replace(tmp, dest)


def generate(force=False, log=print):
    """Write missing (or stale) variants. Returns (written, skipped, missing)."""
    written = skipped = 0
    missing = []
    for entry in manifest.all_entries():
        if entry["kind"] not in ("color", "clouds"):
            continue
        src = os.path.join(IMAGES, entry["out"])
        if not os.path.exists(src):
            missing.append(entry["out"])
            continue
        for width in WIDTHS:
            dest = variant_path(entry["out"], width)
            fresh = os.path.exists(dest) and os.path.getmtime(dest) >= os.path.getmtime(src)
            if fresh and not force:
                skipped += 1
                continue
            make_variant(src, dest, width)
            written += 1
            log(f"  variant  lod/{width}/{entry['out']}")
    log(f"variants: {written} written, {skipped} up to date"
        + (f", {len(missing)} colour maps not on disk" if missing else ""))
    return written, skipped, missing


if __name__ == "__main__":
    generate(force="--force" in sys.argv)
