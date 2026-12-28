#!/usr/bin/env bash
# =============================================================================
# Holt die TCMS-Quelle des vendorten Vertrags für den CI-Job tcms-vertrag.
#
#   bash scripts/tcms/quelle-holen.sh <ziel-verzeichnis>
#
# Klont das TCMS-Repository ohne Blobs (git archive lädt die nötigen nach) und
# prüft, dass genau der Commit aus packages/tcms-contract/VENDOR.json vorhanden
# ist; er muss auf einem Zweig oder Tag liegen. Geklont wird ohne Anmeldung:
# Ist das Repository für den Runner nicht lesbar, bricht das Skript sofort ab.
# TCMS_QUELLE_URL überschreibt die Adresse (nur für Prüfläufe außerhalb der CI).
# =============================================================================

set -euo pipefail
ZIEL=${1:?Aufruf: quelle-holen.sh <ziel-verzeichnis>}
WURZEL="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
URL=${TCMS_QUELLE_URL:-https://git.hirschmann-koxha.de/TaxTronik/tcms.git}
COMMIT="$(node -p 'require(process.argv[1]).quelle.commit' "$WURZEL/packages/tcms-contract/VENDOR.json")"
[[ $COMMIT =~ ^[0-9a-f]{40}$ ]] || { echo "quelle-holen: Commit in VENDOR.json ungültig" >&2; exit 1; }
GIT_TERMINAL_PROMPT=0 git clone -q --filter=blob:none --no-checkout "$URL" "$ZIEL" ||
  { echo "quelle-holen: TCMS-Repository nicht lesbar (Lesezugriff des Runners prüfen)" >&2; exit 1; }
git -C "$ZIEL" cat-file -e "$COMMIT^{commit}" ||
  { echo "quelle-holen: tcms@$COMMIT ist im Repository nicht erreichbar" >&2; exit 1; }
echo "tcms@$COMMIT"
