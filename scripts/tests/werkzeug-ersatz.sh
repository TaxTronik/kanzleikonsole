# shellcheck shell=bash
# Statt des Werkzeug-Containers (scripts/ops/werkzeug.sh) das Werkzeug aus dem
# Checkout: gleiche Argumente, Umgebung aus `-e NAME=wert` und der
# Prozessumgebung. Fuer Tests ohne gebautes Worker-Image. Erwartet REPO_ROOT.
werkzeug_aus_dem_checkout() {
  local umgebung=() quelle
  while [[ "$1" != "--" ]]; do
    [[ "$1" != -e || "$2" != *=* ]] || umgebung+=("$2")
    shift
  done
  shift
  case "$2" in
    dist/werkzeug/sicherung.js) quelle=apps/web/scripts/sicherung.ts ;;
    dist/werkzeug/s3-preflight.js) quelle=packages/storage/scripts/s3-preflight.ts ;;
    *) echo "Werkzeug ohne Quelle im Test: $2" >&2; return 1 ;;
  esac
  shift 2
  ( cd "$REPO_ROOT/${quelle%/scripts/*}" && env "${umgebung[@]}" pnpm exec tsx "scripts/${quelle##*/scripts/}" "$@" ) 2>&1
}
