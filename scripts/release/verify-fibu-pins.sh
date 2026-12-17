#!/usr/bin/env bash
# =============================================================================
# Release-Gate fuer die fibu-Images (ADR 0016, F5; Muster verify-tcms-pins.sh).
#
#   bash scripts/release/verify-fibu-pins.sh --prefix <registry>/<owner> \
#     [--commit <sha>] [--repo <pfad>]
#
# Liest infra/compose/fibu-release.env aus dem Release-Commit (Standard: HEAD
# des Repositorys dieses Skripts), genau wie die Operator-CLI beim Kunden, und
# prueft fuer fibu-worker, fibu-migrate und fibu-api: Das Image existiert unter
# genau diesem Digest in der Release-Registry (docker pull per Digest prueft
# den Inhalt) und traegt das Label org.opencontainers.image.version der
# fibu-Version. Ohne Pins (kein fibu im Release, etwa solange kein fibu-Tag
# existiert) endet das Gate erfolgreich, ohne die Registry zu fragen: Ein
# Release der Konsole scheitert nie an fehlenden fibu-Images. Pins ohne
# fibu-api-Digest weist es ab (fail closed), ebenfalls ohne Registry-Zugriff.
# Die Images baut und veroeffentlicht das fibu-Repository (TaxTronik/fibu) in
# dieselbe Registry (docs/operations/fibu-betrieb.md, Abschnitt 3).
# =============================================================================
set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../ops-lib.sh
source "$SCRIPT_ROOT/scripts/ops-lib.sh"

prefix=""
commit=""
repo="$SCRIPT_ROOT"
while (( $# > 0 )); do
  case "$1" in
    --prefix|--commit|--repo)
      [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || die "$1 erwartet einen Wert."
      case "$1" in
        --prefix) prefix="$2" ;;
        --commit) commit="$2" ;;
        --repo) repo="$2" ;;
      esac
      shift 2
      ;;
    *) die "Unbekannte Option: $1" ;;
  esac
done
[[ "$prefix" =~ ^[a-z0-9][a-z0-9.:-]*/[a-z0-9][a-z0-9._/-]*$ ]] || \
  die "--prefix muss <registry>/<projekt> sein."
ROOT="$repo"
[[ -n "$commit" ]] || commit="$(git -C "$ROOT" rev-parse HEAD)"

pins="$(fibu_read_release_pins "$commit")" || die "fibu-Pins im Release-Commit sind ungueltig."
fibu_split_pins "$pins"
version="$_FIBU_PIN_VERSION"
if [[ -z "$version" ]]; then
  echo "Kein fibu-Release verankert (infra/compose/fibu-release.env leer); nichts zu pruefen."
  exit 0
fi

for role in worker migrate api; do
  digest="$(fibu_pin_digest "$role")"
  ref="${prefix%/}/fibu-$role:${version}@${digest}"
  docker pull "$ref" >/dev/null || die "fibu-$role ist unter $ref nicht in der Release-Registry verfuegbar."
  label="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}}' "$ref")" || \
    die "Labels von $ref nicht lesbar."
  [[ "$label" == "$version" ]] || \
    die "fibu-$role traegt version=$label statt der verankerten fibu-Version $version."
done
echo "OK: fibu-worker, fibu-migrate und fibu-api $version liegen per Digest in $prefix und tragen das Versionslabel."
