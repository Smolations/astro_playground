#!/usr/bin/env python3
"""check_sync.py — verify texture provenance agrees across the sources.

Adding a texture touches three places that must stay in sync by hand:
  * tools/textures/manifest.py  — fetch plan + provenance (the source of truth)
  * priv/repo/seeds.exs         — the DB rows (Seeds.Tex.{sss,usgs,schenk})
  * BODIES.md                   — the human-readable per-body rationale

This joins the manifest to the seed calls by output FILENAME and flags drift:
  ERROR  a filename seeded with no manifest entry (no provenance, unfetchable)
  ERROR  fidelity disagreement (manifest vs seeds)
  ERROR  kind/field disagreement (color->map, normal->normal, emissive->emissive,
         specular->specular, clouds->clouds)
  ERROR  source-family vs seed-helper disagreement (sss/usgs/schenk); a
         normal map seeded with `relief: "..."` comes from its own source
         instead, and that string must equal the manifest's attribution
  WARN   a filename in the manifest but not seeded (fetchable, not yet a DB row)

Pure stdlib + the import-only manifest module — runs on the host, no Docker.
Exit 0 if no ERRORs (WARNs allowed), 1 if any ERROR, 2 on setup failure.

Run from anywhere:  .claude/skills/add-texture/scripts/check_sync.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
MANIFEST_DIR = ROOT / "tools" / "textures"
SEEDS = ROOT / "priv" / "repo" / "seeds.exs"

# manifest `kind` -> the seeds / textures-schema field that should carry it
KIND_FIELD = {"color": "map", "normal": "normal", "emissive": "emissive", "specular": "specular", "clouds": "clouds", "rings": "rings"}
# seeds helper -> a substring that must appear in the manifest entry's `source`
HELPER_SOURCE = {
    "sss": "Solar System Scope",
    "usgs": "USGS",
    "schenk": "Cassini",  # the Schenk/Commons source string names Cassini ISS
    "voyager": "Voyager",
    "stooke": "Stooke",
    "pia": "PIA",
}

CALL_RE = re.compile(r"Seeds\.Tex\.(sss|usgs|schenk|voyager|stooke|pia)\(")
FILE_RE = re.compile(r"(\w+):\s*\"([^\"]+\.(?:jpe?g|png|tif))\"")
FID_RE = re.compile(r"fidelity:\s*:(\w+)")
RELIEF_RE = re.compile(r"relief:\s*\"([^\"]+)\"")


def load_manifest():
    sys.path.insert(0, str(MANIFEST_DIR))
    try:
        import manifest
    except Exception as e:  # noqa: BLE001
        print(f"setup error: cannot import {MANIFEST_DIR}/manifest.py: {e}")
        sys.exit(2)
    by_file = {e["out"]: e for e in manifest.all_entries()}
    return by_file, set(getattr(manifest, "UNOBTAINABLE", []))


def _call_args(text, start):
    """Return the argument text of a call whose '(' ends at `start`, scanning to
    the matching ')' so calls may span lines. Parens inside strings are ignored."""
    depth, i, in_str = 1, start, False
    while i < len(text) and depth:
        c = text[i]
        if c == '"' and text[i - 1] != "\\":
            in_str = not in_str
        elif not in_str:
            depth += {"(": 1, ")": -1}.get(c, 0)
        i += 1
    return text[start:i - 1]


def load_seeds():
    text = SEEDS.read_text()
    rows = []
    for m in CALL_RE.finditer(text):
        line_start = text.rfind("\n", 0, m.start()) + 1
        if text[line_start:m.start()].lstrip().startswith("#"):
            continue  # commented-out call
        args = _call_args(text, m.end())
        line = text.count("\n", 0, m.start()) + 1
        fid = FID_RE.search(args)
        relief = RELIEF_RE.search(args)
        for field, fname in FILE_RE.findall(args):
            rows.append({
                "helper": m.group(1), "field": field, "file": fname,
                "fidelity": fid.group(1) if fid else None, "line": line,
                "relief": relief.group(1) if relief and field == "normal" else None,
            })
    return rows


def main():
    by_file, _unobtainable = load_manifest()
    seeds = load_seeds()
    errors, warns = [], []
    seeded = {r["file"] for r in seeds}

    for r in seeds:
        e = by_file.get(r["file"])
        if e is None:
            errors.append(
                f"seeds.exs:{r['line']}  {r['file']} seeded via {r['helper']}() but has "
                f"NO manifest entry — no provenance, cannot be re-fetched")
            continue
        if r["fidelity"] and e["fidelity"] and r["fidelity"] != e["fidelity"]:
            errors.append(
                f"seeds.exs:{r['line']}  {r['file']} fidelity :{r['fidelity']} "
                f"!= manifest '{e['fidelity']}'")
        want_field = KIND_FIELD.get(e["kind"])
        if want_field and r["field"] != want_field:
            errors.append(
                f"seeds.exs:{r['line']}  {r['file']} is manifest kind '{e['kind']}' "
                f"(expect field '{want_field}:') but seeded as '{r['field']}:'")
        if r["relief"]:
            if r["relief"] != e["attribution"]:
                errors.append(
                    f"seeds.exs:{r['line']}  {r['file']} relief credit '{r['relief']}' "
                    f"!= manifest attribution '{e['attribution']}'")
            continue
        want_src = HELPER_SOURCE.get(r["helper"], "")
        if want_src and want_src.lower() not in e["source"].lower():
            errors.append(
                f"seeds.exs:{r['line']}  {r['file']} seeded via {r['helper']}() but "
                f"manifest source is '{e['source']}'")

    for out, e in sorted(by_file.items()):
        if out not in seeded:
            warns.append(
                f"manifest  {out} ({e['body']}, {e['kind']}, {e['fidelity']}) is "
                f"fetchable but NOT seeded in seeds.exs")

    for w in warns:
        print(f"WARN   {w}")
    for er in errors:
        print(f"ERROR  {er}")
    print()
    print(f"{len(by_file)} manifest entries, {len(seeds)} seeded texture refs — "
          f"{len(errors)} error(s), {len(warns)} warning(s).")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
