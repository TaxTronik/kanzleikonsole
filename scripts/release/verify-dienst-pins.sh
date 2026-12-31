#!/usr/bin/env bash
# =============================================================================
# Release-Gate fuer die Images der verwalteten Dienste Tax-CMS und fibu.
#
#   bash scripts/release/verify-{tcms,fibu}-pins.sh --prefix <registry>/<owner> \
#     [--commit <sha>] [--repo <pfad>]
#
# Liest infra/compose/<dienst>-release.env aus dem Release-Commit (Standard:
# HEAD des Repositorys dieses Skripts), genau wie die Operator-CLI beim Kunden,
# und prueft je Image: Es existiert unter genau diesem Digest in der
# Release-Registry (docker pull per Digest prueft den Inhalt) und traegt das
# Label org.opencontainers.image.version der Dienst-Version. Ohne Pins endet das
# Gate erfolgreich, ohne die Registry zu fragen: Ein Release der Konsole
# scheitert nie an einem Dienst, den es nicht verankert. Unvollstaendige Pins
# weist es ab, ebenfalls ohne Registry-Zugriff. Die Images bauen und
# veroeffentlichen die Repositorys der Dienste in dieselbe Registry
# (docs/operations/tcms-betrieb.md und fibu-betrieb.md, Abschnitt 3).
# =============================================================================
set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../ops-lib.sh
source "$SCRIPT_ROOT/scripts/ops-lib.sh"

d="${1:-}"
[[ "$d" == "tcms" || "$d" == "fibu" ]] || die "Nutzung: verify-dienst-pins.sh tcms|fibu --prefix <registry>/<owner>"
shift
name="${DIENST[$d.name]}"

prefix=""
commit=""
repo="$SCRIPT_ROOT"
while (( $# > 0 )); do
  case "$1" in
    --prefix|--commit|--repo)
      [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || die "$1 erwartet einen Wert."
      printf -v "${1#--}" '%s' "$2"
      shift 2
      ;;
    *) die "Unbekannte Option: $1" ;;
  esac
done
[[ "$prefix" =~ ^[a-z0-9][a-z0-9.:-]*/[a-z0-9][a-z0-9._/-]*$ ]] || \
  die "--prefix muss <registry>/<projekt> sein."
ROOT="$repo"
[[ -n "$commit" ]] || commit="$(git -C "$ROOT" rev-parse HEAD)"

dienst_pins_lesen "$d" "$commit" || die "$name-Pins im Release-Commit sind ungueltig."
version="${_PIN[version]}"
if [[ -z "$version" ]]; then
  echo "Kein $name-Release verankert (${DIENST[$d.pins]} leer); nichts zu pruefen."
  exit 0
fi

geprueft=""
for role in ${DIENST[$d.prueffolge]}; do
  ref="${prefix%/}/$d-$role:${version}@${_PIN[$role]}"
  docker pull "$ref" >/dev/null || die "$d-$role ist unter $ref nicht in der Release-Registry verfuegbar."
  label="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}}' "$ref")" || \
    die "Labels von $ref nicht lesbar."
  [[ "$label" == "$version" ]] || \
    die "$d-$role traegt version=$label statt der verankerten $name-Version $version."
  geprueft+="${geprueft:+, }$d-$role"
done
echo "OK: $geprueft $version liegen per Digest in $prefix und tragen das Versionslabel."
