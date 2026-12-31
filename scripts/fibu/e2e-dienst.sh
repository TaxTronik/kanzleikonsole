#!/usr/bin/env bash
# =============================================================================
# fibu-Dienst für die E2E-Suite der Konsole (F6, CI-Job e2e-paranoid).
#
#   bash scripts/fibu/e2e-dienst.sh start <fibu-checkout> <konsole-geheim-verzeichnis>
#   bash scripts/fibu/e2e-dienst.sh stop
#
# Startet fibu-db, Migrationsläufer, fibu-api und fibu-worker aus genau dem
# Commit, aus dem packages/fibu-contract vendort ist (Quellkanal wie der Job
# fibu-vertrag; kein Skip-Marker in den fibu-Specs, deshalb läuft der echte
# Dienst). Die API ist nur auf 127.0.0.1:3300 veröffentlicht: Die Web-App
# läuft im Job als Produktions-Build und erlaubt http:// nur zum verwalteten
# Dienst `fibu-api:3300` (packages/config, checkFibu); der Job trägt
# `fibu-api` in /etc/hosts auf 127.0.0.1 ein.
#
# Kanzlei und Worker nutzen den Zugang `kanzlei` (KANZLEI, PRUEFER, SYSTEM), das
# Mandantenportal den Zugang `portal` (MANDANT) mit eigenem Token und Schlüssel;
# mit dem der Kanzlei weist fibu seine Anfragen ab.
#
# Für beide legt `start` Dienst-Token und privaten Akteursschlüssel als Dateien
# (0600) im genannten Verzeichnis ab und schreibt die Umgebung nach stdout, zum
# Anhängen an $GITHUB_ENV: FIBU_DEPLOYMENT=managed, FIBU_URL, *_FILE und kid für
# die Kanzlei, dieselben Angaben des Portals als FIBU_PORTAL_*. Der Portalprozess
# bekommt sie unter den Namen ohne PORTAL. Alles sind Wegwerfwerte dieses Laufs. Präfix
# FIBU_E2E_PRAEFIX (Standard fibu-e2e); `stop` entfernt Container, Volume,
# Netz und Images. FIBU_E2E_PORT (Standard 3300) nur für lokale Prüfstacks;
# dann zeigt FIBU_URL auf 127.0.0.1 (nur außerhalb von NODE_ENV=production
# zulässig).
# =============================================================================

set -euo pipefail
umask 077
WURZEL="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
# shellcheck source=scripts/fibu/dienst-lib.sh
source "$WURZEL/scripts/fibu/dienst-lib.sh"

P=${FIBU_E2E_PRAEFIX:-fibu-e2e}
PORT=${FIBU_E2E_PORT:-3300}
[[ $PORT =~ ^[1-9][0-9]{3,4}$ ]] || { echo "e2e-dienst: Port ungültig" >&2; exit 64; }
COMMIT="$(fibu_vendor_commit "$WURZEL")"
KID=konsole-e2e
fehler() {
  printf 'e2e-dienst: FEHLER: %s\n' "$*" >&2
  exit 1
}

case "${1:-}" in
  start)
    FIBU=${2:?Aufruf: e2e-dienst.sh start <fibu-checkout> <konsole-geheim-verzeichnis>}
    ZIEL=${3:?Aufruf: e2e-dienst.sh start <fibu-checkout> <konsole-geheim-verzeichnis>}
    fibu_vorbereiten "$FIBU" "$COMMIT" "$P"
    TMP="$(mktemp -d)"
    trap 'rm -rf "$TMP"' EXIT
    printf 'e2e-dienst: baue fibu@%s (api, migrate, worker)\n' "${COMMIT:0:12}" >&2
    fibu_bauen "$FIBU" "$COMMIT" "$TMP" "$P" api migrate worker || fehler 'Build gescheitert'
    fibu_geheimnisse "$TMP" "$P-db" "$KID"
    fibu_db_und_migration "$P" "$COMMIT" "$TMP" || fehler 'Datenbank oder migrate gescheitert'
    fibu_api_starten "$P" "$COMMIT" "127.0.0.1:$PORT" || fehler 'api nicht gesund'
    fibu_worker_starten "$P" "$COMMIT" || fehler 'worker läuft nicht'
    mkdir -p "$ZIEL"
    install -m 0600 "$TMP/konsole/token" "$ZIEL/fibu-dienst-token"
    install -m 0600 "$TMP/konsole/schluessel.b64" "$ZIEL/fibu-akteur-schluessel"
    install -m 0600 "$TMP/portal/token" "$ZIEL/fibu-portal-dienst-token"
    install -m 0600 "$TMP/portal/schluessel.b64" "$ZIEL/fibu-portal-akteur-schluessel"
    ziel="$(cd -- "$ZIEL" && pwd -P)"
    printf 'e2e-dienst: fibu-api gesund auf 127.0.0.1:%s, worker läuft\n' "$PORT" >&2
    printf 'FIBU_DEPLOYMENT=managed\n'
    if [[ $PORT == 3300 ]]; then
      printf 'FIBU_URL=http://fibu-api:3300\n'
    else
      printf 'FIBU_URL=http://127.0.0.1:%s\n' "$PORT"
    fi
    printf 'FIBU_SERVICE_TOKEN_FILE=%s/fibu-dienst-token\n' "$ziel"
    printf 'FIBU_ACTOR_PRIVATE_KEY_FILE=%s/fibu-akteur-schluessel\n' "$ziel"
    printf 'FIBU_ACTOR_KEY_ID=%s\n' "$KID"
    printf 'FIBU_PORTAL_SERVICE_TOKEN_FILE=%s/fibu-portal-dienst-token\n' "$ziel"
    printf 'FIBU_PORTAL_ACTOR_PRIVATE_KEY_FILE=%s/fibu-portal-akteur-schluessel\n' "$ziel"
    printf 'FIBU_PORTAL_ACTOR_KEY_ID=%s-portal\n' "$KID"
    ;;
  stop)
    fibu_aufraeumen "$P" "$COMMIT"
    ;;
  *)
    echo 'Aufruf: e2e-dienst.sh start <fibu-checkout> <verzeichnis> | stop' >&2
    exit 64
    ;;
esac
