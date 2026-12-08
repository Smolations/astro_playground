#!/usr/bin/env bash
# One entry point for every AstroPlayground test suite (#34).
#
#   scripts/test.sh                  run the minimal suites for what changed vs main
#   scripts/test.sh --dry-run        show that choice, and why, without running it
#   scripts/test.sh backend spice    run just these suites
#   scripts/test.sh e2e:smoke        one e2e thread (e2e/smoke.json)
#   scripts/test.sh review:daynight  one review set (review/daynight.json)
#   scripts/test.sh all              backend, spice, e2e and review
#
# Suites:
#   backend  mix test: unit tests and request specs           seconds
#   spice    mix test --only spice: SPICE truth tests         seconds, needs kernels
#   textures texture tool maths + landmark checks on the maps  seconds
#   e2e      Tier 1 headless assertions (e2e/*.json)          ~10 s per scene
#   review   Tier 2 review shots + checklists (review/*.json) minutes, plus judgement
#
# The change-based default maps each changed file (committed on this branch,
# uncommitted, or untracked) through scripts/test-map.txt.
#
# Options: --base REF (compare against REF instead of main), --dry-run, -h.
# Exit: non-zero if backend, spice, textures or e2e fails. review never fails the run;
# it prints the contact sheet to walk.
# Needs the stack up (docker compose up -d).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

BASE=main
DRY=0
ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run|-n) DRY=1 ;;
    --base) BASE="${2:?--base needs a ref}"; shift ;;
    -h|--help) sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) ARGS+=("$1") ;;
  esac
  shift
done

ORDER=(backend spice textures e2e review)
declare -A WANT=()    # suite -> 1
declare -A ONLY=()    # suite -> comma list of threads/sets ("" = all of them)
declare -A WHY=()     # suite -> newline list of reasons

# add <suite[:a,b]> <reason>
add() {
  local suite="${1%%:*}" sub=""
  [[ "$1" == *:* ]] && sub="${1#*:}"
  WANT[$suite]=1
  if [ -z "$sub" ]; then
    ONLY[$suite]="*"
  elif [ "${ONLY[$suite]:-}" != "*" ]; then
    ONLY[$suite]="${ONLY[$suite]:+${ONLY[$suite]},}$sub"
  fi
  WHY[$suite]+="$2"$'\n'
}

if [ ${#ARGS[@]} -gt 0 ]; then
  for a in "${ARGS[@]}"; do
    case "${a%%:*}" in
      all) for s in "${ORDER[@]}"; do add "$s" "requested (all)"; done ;;
      backend|spice|textures|e2e|review) add "$a" "requested" ;;
      *) echo "unknown suite: $a (backend, spice, textures, e2e[:thread], review[:set], all)" >&2; exit 2 ;;
    esac
  done
else
  MERGE_BASE="$(git merge-base "$BASE" HEAD 2>/dev/null)" || { echo "can't find merge base with $BASE" >&2; exit 2; }
  mapfile -t CHANGED < <({ git diff --name-only "$MERGE_BASE"; git ls-files --others --exclude-standard; } | sort -u)
  if [ ${#CHANGED[@]} -eq 0 ]; then
    echo "No changes against $BASE: nothing to run. (Name suites to run them anyway, e.g. scripts/test.sh all.)"
    exit 0
  fi

  mapfile -t RULES < <(grep -vE '^\s*(#|$)' scripts/test-map.txt)
  for f in "${CHANGED[@]}"; do
    matched=0
    for rule in "${RULES[@]}"; do
      read -r glob suites <<<"$rule"
      # shellcheck disable=SC2053  # the glob is meant to match as a pattern
      if [[ "$f" == $glob ]]; then
        matched=1
        stem="$(basename "${f%.*}")"
        for s in $suites; do
          [ "$s" = "-" ] && continue
          add "${s//\{stem\}/$stem}" "$f"
        done
        break
      fi
    done
    [ $matched = 1 ] || { add backend "$f (unmapped)"; add e2e "$f (unmapped)"; }
  done
fi

# --- report the choice ---
SELECTED=()
for s in "${ORDER[@]}"; do [ -n "${WANT[$s]:-}" ] && SELECTED+=("$s"); done
if [ ${#SELECTED[@]} -eq 0 ]; then
  echo "Only docs/config changed against $BASE: nothing to run."
  exit 0
fi

echo "Suites:"
for s in "${SELECTED[@]}"; do
  scope=""
  [ "${ONLY[$s]}" != "*" ] && scope=":$(tr ',' '\n' <<<"${ONLY[$s]}" | sort -u | paste -sd, -)"
  mapfile -t reasons < <(printf '%s' "${WHY[$s]}" | sort -u)
  shown="$(printf '%s\n' "${reasons[@]:0:3}" | awk 'NR > 1 { printf ", " } { printf "%s", $0 }')"
  more=$(( ${#reasons[@]} - 3 ))
  [ $more -gt 0 ] && shown+=", +$more more"
  echo "  $s$scope  ($shown)"
done
[ $DRY = 1 ] && exit 0

# --- preflight: the stack ---
running="$(docker compose ps --status running --services 2>/dev/null)"
need=(app)
{ [ -n "${WANT[e2e]:-}" ] || [ -n "${WANT[review]:-}" ]; } && need+=(assets)
for svc in "${need[@]}"; do
  grep -qx "$svc" <<<"$running" || { echo "The $svc service isn't running. Start the stack: docker compose up -d" >&2; exit 2; }
done

STAMP="$(date +%Y%m%d-%H%M%S)"
declare -A RESULT=()

# Copy the selected spec files into a run dir (the driver takes one dir).
stage_specs() { # <src-dir> <dest-dir> <selection>
  local src="$1" dest="$2" sel="$3"
  mkdir -p "$dest"
  if [ "$sel" = "*" ]; then
    cp "$src"/*.json "$dest"/
  else
    for name in $(tr ',' '\n' <<<"$sel" | sort -u); do
      [ -f "$src/$name.json" ] || { echo "no such spec: $src/$name.json" >&2; return 1; }
      cp "$src/$name.json" "$dest"/
    done
  fi
}

for s in "${SELECTED[@]}"; do
  echo
  echo "=== $s"
  case "$s" in
    backend)
      docker compose exec -T -e MIX_ENV=test app mix test
      RESULT[$s]=$? ;;
    spice)
      docker compose exec -T -e MIX_ENV=test app mix test --only spice
      RESULT[$s]=$? ;;
    textures)
      docker compose run --rm -T --entrypoint python3 textures -m unittest discover -s tools/textures -p 'test_*.py'
      RESULT[$s]=$? ;;
    e2e)
      out="tmp/e2e/$STAMP"
      if stage_specs e2e "$out/specs" "${ONLY[$s]}"; then
        scripts/render/run.sh "$out/specs" "$out"
        RESULT[$s]=$?
        [ ${RESULT[$s]} = 0 ] || echo "e2e output (failure screenshots): $out"
      else
        RESULT[$s]=2
      fi ;;
    review)
      out="tmp/review/$STAMP"
      if stage_specs review "$out/specs" "${ONLY[$s]}"; then
        scripts/render/run.sh "$out/specs" "$out"
        rc=$?
        if [ $rc = 2 ]; then
          echo "review: the driver crashed (see above)"
        else
          echo "review: walk the checklists in review/README.md"
          echo "  contact sheet: $out/index.html"
          echo "  report:        $out/report.md"
        fi
      fi
      RESULT[$s]=review ;;
  esac
done

echo
echo "Summary:"
status=0
for s in "${SELECTED[@]}"; do
  r="${RESULT[$s]}"
  if [ "$r" = review ]; then
    echo "  review   shots ready (needs judgement)"
  elif [ "$r" = 0 ]; then
    printf '  %-8s passed\n' "$s"
  else
    printf '  %-8s FAILED\n' "$s"
    status=1
  fi
done
exit $status
