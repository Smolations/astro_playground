#!/usr/bin/env bash
# Drive the AstroPlayground SPA headlessly: screenshots, e2e assertions and
# review sets. See shot.js for the spec format and step vocabulary.
#
# Usage: run.sh <spec.json | spec-dir> <out-dir> [viewport] [base-url]
#   spec        one spec file, or a directory of them (each run in a fresh context)
#   out-dir     where screenshots and reports land (created if missing)
#   viewport    WxH default for specs that don't set one (default 1000x800)
#   base-url    default http://assets:5173 (reached from inside the compose net)
# Env: AP_NETWORK overrides the auto-discovered compose network.
#
# Exit: 0 clean, 1 failed assertion(s) or page error(s), 2 driver crash.
set -euo pipefail

SPECS="${1:?usage: run.sh <spec.json|dir> <out-dir> [viewport] [base-url]}"
OUT="${2:?usage: run.sh <spec.json|dir> <out-dir> [viewport] [base-url]}"
VIEWPORT="${3:-1000x800}"
BASE="${4:-http://assets:5173}"

# Default compose project name is the repo dir (astro_playground); auto-discover
# the network so a renamed checkout still works.
NET="${AP_NETWORK:-}"
if [ -z "$NET" ]; then
  NET="$(docker network ls --format '{{.Name}}' | grep -m1 'astro.*_default' || true)"
  NET="${NET:-astro_playground_default}"
fi

DRIVER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SPECS_ABS="$(cd "$(dirname "$SPECS")" && pwd)/$(basename "$SPECS")"
mkdir -p "$OUT"
OUT_ABS="$(cd "$OUT" && pwd)"
# Persistent playwright-npm cache so repeat runs skip the ~15s install.
CACHE="${TMPDIR:-/tmp}/aplay-pw-cache"
mkdir -p "$CACHE"

# A single spec file is named after itself, not the mount point.
SPEC_NAME=""
[ -f "$SPECS_ABS" ] && SPEC_NAME="$(basename "$SPECS_ABS" .json)"

# Playwright is pinned to v1.48.0 to match the image tag; bump both together.
docker run --rm --network "$NET" --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -e BASE_URL="$BASE" -e VIEWPORT="$VIEWPORT" -e SPEC_NAME="$SPEC_NAME" -e CPU_THROTTLE="${CPU_THROTTLE:-}" \
  -v "$DRIVER_DIR:/render:ro" \
  -v "$SPECS_ABS:/specs:ro" \
  -v "$OUT_ABS:/out" \
  -v "$CACHE:/pw" \
  mcr.microsoft.com/playwright:v1.48.0-jammy \
  bash -c 'npm i --prefix /pw playwright@1.48.0 >/dev/null 2>&1; NODE_PATH=/pw/node_modules node /render/shot.js'
