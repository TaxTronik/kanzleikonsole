#!/usr/bin/env bash
# =============================================================================
# Holt die fibu-Quelle des vendorten Vertrags für Prüfläufe der CI (Jobs
# fibu-vertrag und e2e-paranoid, F5/F6).
#
#   bash scripts/fibu/quelle-holen.sh <ziel-verzeichnis>
#
# Klont das öffentliche fibu-Repository ohne Blobs (git archive lädt die
# nötigen nach) und prüft, dass genau der Commit aus
# packages/fibu-contract/VENDOR.json vorhanden ist. Ein anderer Commit wäre ein
# Befund des Vendor-Guards; der Commit muss auf einem Zweig oder Tag des
# öffentlichen Repositorys liegen (ein AGit-Pull-Request allein genügt nicht).
# FIBU_QUELLE_URL überschreibt die Adresse (nur für Prüfläufe außerhalb der CI).
# =============================================================================

set -euo pipefail
ZIEL=${1:?Aufruf: quelle-holen.sh <ziel-verzeichnis>}
WURZEL="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
# shellcheck source=scripts/fibu/dienst-lib.sh
source "$WURZEL/scripts/fibu/dienst-lib.sh"
URL=${FIBU_QUELLE_URL:-https://git.hirschmann-koxha.de/TaxTronik/fibu.git}
COMMIT="$(fibu_vendor_commit "$WURZEL")"
[[ $COMMIT =~ ^[0-9a-f]{40}$ ]] || { echo "quelle-holen: Commit in VENDOR.json ungültig" >&2; exit 1; }
git clone -q --filter=blob:none --no-checkout "$URL" "$ZIEL"
git -C "$ZIEL" cat-file -e "$COMMIT^{commit}" ||
  { echo "quelle-holen: fibu@$COMMIT ist im Repository nicht erreichbar" >&2; exit 1; }
echo "fibu@$COMMIT"
