#!/usr/bin/env bash
#
# coverage.sh — probe a NAIF .bsp kernel's REAL ephemeris coverage.
#
# Lists the NAIF ids that actually have an SPK segment in the file (via spkobj)
# and each one's coverage window (via spkcov). This is the ground truth the
# kernel's .cmt comment file can misreport — the .cmt constants table lists
# moons the file has no ephemeris for. Trust THIS, not the .cmt.
#
# Usage:
#   coverage.sh spk/satellites/foo.bsp          # path relative to priv/kernels
#   coverage.sh priv/kernels/spk/satellites/foo.bsp
#
# The kernel must already be on disk (download first with
#   docker compose run --rm app mix run -e 'AstroPlayground.Kernels.get_file("spk/satellites/foo.bsp")'
# ). Kernels are gitignored/disposable — fetching one commits nothing.
#
# Runs inside the app container (reuses a running one, else a throwaway).

set -euo pipefail

REL="${1:-}"
if [ -z "$REL" ]; then
  echo "usage: coverage.sh <kernel-path>   e.g. spk/satellites/sat427.bsp" >&2
  exit 2
fi

# Accept either a priv/kernels-relative path or a full repo path.
case "$REL" in
  priv/kernels/*) KPATH="$REL" ;;
  *)              KPATH="priv/kernels/$REL" ;;
esac

# Reuse a running app container if there is one; otherwise spin a throwaway.
if [ -n "$(docker compose ps -q app 2>/dev/null)" ]; then
  DC=(docker compose exec -T app)
else
  DC=(docker compose run --rm -T app)
fi

"${DC[@]}" python3 -I - "$KPATH" <<'PY'
import os
import sys
import spiceypy as s

path = sys.argv[1]
lsk = "priv/kernels/lsk/naif0012.tls"

if not os.path.exists(path):
    rel = path.replace("priv/kernels/", "", 1)
    print(f"NOT ON DISK: {path}")
    print("Kernels are gitignored/disposable. Download it first (commits nothing):")
    print(f"  docker compose run --rm app mix run -e "
          f"'AstroPlayground.Kernels.get_file(\"{rel}\")'")
    sys.exit(1)

s.furnsh(lsk)  # needed for et2utc

ids = s.cell_int(2000)
s.spkobj(path, ids)
body_ids = sorted(ids)

if not body_ids:
    print(f"{path}: NO ephemeris segments — nothing here would resolve via furnsh.")
    sys.exit(1)

print(f"Real ephemeris segments in {path}:")
print(f"{'NAIF':>7}  {'from':<21}  {'to':<21}")
for b in body_ids:
    cov = s.cell_double(4000)
    s.spkcov(path, b, cov)
    n = s.wncard(cov)
    if n == 0:
        print(f"{b:>7}  (no coverage window)")
        continue
    start, _ = s.wnfetd(cov, 0)
    _, end = s.wnfetd(cov, n - 1)
    print(f"{b:>7}  {s.et2utc(start, 'C', 0):<21}  {s.et2utc(end, 'C', 0):<21}")

print()
print("^ These are the bodies you can seed + orbit from this kernel. Confirm the")
print("  ids you want appear here with a window spanning the render epoch (~2026);")
print("  ignore anything that only shows up in the .cmt comment file.")
PY
