#!/usr/bin/env bash
# =============================================================================
# Vertragstest der Konsole gegen einen echten fibu-Dienst (fibu-Anbindung F5).
#
#   bash scripts/fibu/vertragstest.sh <fibu-checkout> [<commit>]
#
# Baut fibu-api, fibu-migrate und fibu-worker aus genau dem Commit, aus dem
# packages/fibu-contract vendort ist (VENDOR.json, `quelle.commit`; ein anderer
# Commit nur ausdrücklich als zweites Argument), startet PostgreSQL, den
# Migrationsläufer, die API und den Worker (erstellt den Export der
# Prüferansicht) mit Geheimnissen nur als Dateien, veröffentlicht die API nur
# auf 127.0.0.1 und führt vertrag-dienst.test.ts und vertrag-pruefer.test.ts
# (packages/fibu-client/src/__tests__) mit dem echten Client aus, mit eigenem
# Token und Schlüssel je Aufrufer (`kanzlei` und `portal`). Mit
# FIBU_VERTRAG_AUFZEICHNEN=1 schreibt der zweite die Antworten neu, mit denen die
# Tests der Prüferseiten rendern (packages/fibu-client/src/testing). Die Bausteine (Bauen aus `git archive`, Wegwerfwerte, Volume,
# Start) teilt das Skript mit dem E2E-Lauf (scripts/fibu/dienst-lib.sh).
# Container, Volume und Netz tragen das Präfix FIBU_VERTRAG_PRAEFIX (Standard
# fibu-vertrag-<pid>) und werden am Ende entfernt; Port FIBU_VERTRAG_PORT
# (Standard 23390).
# =============================================================================

set -euo pipefail
umask 077
WURZEL="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
# shellcheck source=scripts/fibu/dienst-lib.sh
source "$WURZEL/scripts/fibu/dienst-lib.sh"

FIBU=${1:?Aufruf: vertragstest.sh <fibu-checkout> [<commit>]}
VENDOR_COMMIT="$(fibu_vendor_commit "$WURZEL")"
COMMIT=${2:-$VENDOR_COMMIT}
P=${FIBU_VERTRAG_PRAEFIX:-fibu-vertrag-$$}
PORT=${FIBU_VERTRAG_PORT:-23390}
[[ $PORT =~ ^[1-9][0-9]{3,4}$ ]] || { echo "vertragstest: Port ungültig" >&2; exit 64; }
fibu_vorbereiten "$FIBU" "$COMMIT" "$P"
[[ $COMMIT == "$VENDOR_COMMIT" ]] ||
  echo "vertragstest: WARNUNG: Commit weicht vom vendorten Vertrag ab ($VENDOR_COMMIT)" >&2

TMP="$(mktemp -d)"
aufraeumen() {
  fibu_aufraeumen "$P" "$COMMIT"
  rm -rf "$TMP"
}
trap aufraeumen EXIT
melde() { printf 'vertragstest: %s\n' "$*"; }
fehler() {
  printf 'vertragstest: FEHLER: %s\n' "$*" >&2
  exit 1
}

melde "baue fibu-api, fibu-migrate und fibu-worker aus fibu@${COMMIT:0:12}"
fibu_bauen "$FIBU" "$COMMIT" "$TMP" "$P" api migrate worker || fehler 'Build gescheitert'
fibu_geheimnisse "$TMP" "$P-db" konsole-vertrag
fibu_db_und_migration "$P" "$COMMIT" "$TMP" || fehler 'Datenbank oder migrate gescheitert'
melde "migrate: $(tail -1 "$TMP/migrate.log")"
fibu_api_starten "$P" "$COMMIT" "127.0.0.1:$PORT" || fehler 'api nicht gesund'
fibu_worker_starten "$P" "$COMMIT" || fehler 'worker läuft nicht'
melde "fibu-api gesund auf 127.0.0.1:$PORT, worker läuft"

cd "$WURZEL"
FIBU_VERTRAG_URL="http://127.0.0.1:$PORT" \
  FIBU_VERTRAG_TOKEN_DATEI="$(fibu_nativ "$TMP/konsole/token")" \
  FIBU_VERTRAG_SCHLUESSEL_DATEI="$(fibu_nativ "$TMP/konsole/schluessel.pem")" \
  FIBU_VERTRAG_KID=konsole-vertrag \
  FIBU_VERTRAG_PORTAL_TOKEN_DATEI="$(fibu_nativ "$TMP/portal/token")" \
  FIBU_VERTRAG_PORTAL_SCHLUESSEL_DATEI="$(fibu_nativ "$TMP/portal/schluessel.pem")" \
  FIBU_VERTRAG_PORTAL_KID=konsole-vertrag-portal \
  pnpm --filter @taxtronik/fibu-client exec vitest run \
  src/__tests__/vertrag-dienst.test.ts src/__tests__/vertrag-pruefer.test.ts ||
  { docker logs "$P-api" 2>&1 | tail -40 >&2 || true; fehler 'Vertragstest rot'; }
melde "Vertragstest gegen fibu@${COMMIT:0:12} bestanden"
