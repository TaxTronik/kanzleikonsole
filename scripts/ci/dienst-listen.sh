#!/usr/bin/env bash
# =============================================================================
# Listen der Operator-CLI am echten Dienst.
#
#   bash scripts/ci/dienst-listen.sh <tcms|fibu> <checkout des Dienstes> [<alte Konsole>]
#
# Baut api und migrate aus dem Commit des vendorten Vertrags (VENDOR.json) und
# startet die API mit den Listen, die ./taxtronik auf einer Wegwerf-Anlage schreibt:
#   1. Bestand mit Listen ohne Aufrufer: Das Image weist sie ab.
#   2. Derselbe Bestand, umgestellt beim Neustart der API: gesund, Zugang wie zuvor.
#   3. Schluesselrotation des Portals in der Wartezeit: alter und neuer gelistet.
#   4. Neue Anlage (setup managed).
#   5. Ein Aufrufer ohne Token: Das Image weist die Liste ab.
# In 2 bis 4 ruft dienst-listen-probe.mjs den Dienst mit beiden Zugaengen auf. Damit
# pruefen auch die Funktionen, die nur der Dienst hat (teileTokenEintrag, pruefeAufrufer).
#
# Den Bestand legt die CLI der alten Konsole an (Checkout eines Stands vor den
# Aufrufern); ohne ihn schreibt die heutige CLI die alten Listen wie bei einem Rollback.
#
# Alles laeuft im Host-Netz auf 127.0.0.1: Port DIENST_LISTEN_PORT (tcms 23294, fibu
# 23394), Datenbank einen hoeher. Container, Volume und Images tragen das Praefix
# DIENST_LISTEN_PRAEFIX und werden am Ende entfernt. Alle Werte entstehen hier und
# stehen nur in Dateien und in der Umgebung, nie in einer Kommandozeile oder Ausgabe.
# =============================================================================
set -euo pipefail
umask 077
WURZEL="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"

melde() { printf 'dienst-listen: %s\n' "$*"; }
fehler() {
  printf 'dienst-listen: FEHLER: %s\n' "$*" >&2
  exit 1
}

D=${1:?Aufruf: dienst-listen.sh <tcms|fibu> <checkout des Dienstes> [<alte Konsole>]}
QUELLE=${2:?Aufruf: dienst-listen.sh <tcms|fibu> <checkout des Dienstes> [<alte Konsole>]}
ALTE_KONSOLE=${3:-}
case "$D" in
  tcms) PORT=${DIENST_LISTEN_PORT:-23294} ;;
  fibu) PORT=${DIENST_LISTEN_PORT:-23394} ;;
  *) fehler 'Dienst muss tcms oder fibu sein' ;;
esac
P=${DIENST_LISTEN_PRAEFIX:-dienst-listen-$D}
[[ $PORT =~ ^[1-9][0-9]{3,4}$ && $P =~ ^[a-z0-9][a-z0-9-]{0,40}$ ]] || fehler 'Port oder Praefix ungueltig'
PG_PORT=$((PORT + 1))
G=${D^^}
COMMIT="$(node -p 'require(process.argv[1]).quelle.commit' "$WURZEL/packages/$D-contract/VENDOR.json")"
git -C "$QUELLE" cat-file -e "$COMMIT^{commit}" 2>/dev/null || fehler "Commit $COMMIT fehlt im Checkout des Dienstes"
PG_IMAGE="$(git -C "$QUELLE" show "$COMMIT:Dockerfile" | sed -n 's/^ARG POSTGRES_IMAGE=//p')"
[[ $PG_IMAGE == postgres:18-alpine@sha256:* ]] || fehler 'POSTGRES_IMAGE nicht im Dockerfile des Dienstes'
IM_NETZ=(--network host --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp)

aufraeumen() {
  docker rm -f -v "$P-api" "$P-migrate" "$P-db" "$P-fuell" >/dev/null 2>&1 || true
  docker volume rm "$P-geheim" >/dev/null 2>&1 || true
  docker image rm "$P-api:probe" "$P-migrate:probe" >/dev/null 2>&1 || true
}
aufraeumen
TMP="$(mktemp -d)"
trap 'aufraeumen; rm -rf "$TMP"' EXIT

# ---------------------------------------------------------------------------
# Wegwerf-Anlage
# ---------------------------------------------------------------------------
# Eigentuemer der Laufzeitdateien setzt die CLI als root; hier liest sie der Test.
mkdir "$TMP/bin"
printf '#!/bin/sh\nexit 0\n' >"$TMP/bin/chown"
chmod +x "$TMP/bin/chown"

# cli <konsole> <code>: Funktionen der CLI dieser Konsole auf der Anlage $ANLAGE.
# Container startet sie keine.
# shellcheck disable=SC2317 # Attrappen, die nur die CLI ruft
cli() (
  PATH="$TMP/bin:$PATH"
  # shellcheck source=/dev/null
  source "$1/scripts/ops-lib.sh"
  # shellcheck disable=SC2034 # liest die CLI
  {
    ENVFILE="$ANLAGE/.env" STATE="$ANLAGE/install-state"
    TCMS_ROTATION_STATE="$ANLAGE/tcms-rotation" TCMS_CODE_KEY_ROTATION_STATE="$ANLAGE/tcms-code-rotation"
    TCMS_BACKUP_STAMP="$ANLAGE/tcms-stempel" TCMS_RESTORE_STATE="$ANLAGE/tcms-restore"
    TCMS_RESTORE_LOCK="$ANLAGE/tcms-restore.lock"
    FIBU_ROTATION_STATE="$ANLAGE/fibu-rotation" FIBU_BACKUP_STAMP="$ANLAGE/fibu-stempel"
    FIBU_RESTORE_STATE="$ANLAGE/fibu-restore" FIBU_SECRETS_DIR="$ANLAGE/fibu-geheim"
    FIBU_LAUFZEIT_DIR="$ANLAGE/betrieb/fibu-laufzeit" FIBU_LAUFZEIT_STAND="$ANLAGE/betrieb.stand"
    S3_GENERATED="$ANLAGE/s3.json"
  }
  docker() { :; }
  smoke_app() { :; }
  smoke_portal() { :; }
  fibu_laufzeit_direkt() { :; }
  fibu_datenorte() { :; }
  eval "$2"
)

neue_anlage() {
  ANLAGE="$TMP/$1"
  mkdir -p "$ANLAGE/betrieb"
  printf '%s\n' NODE_ENV=production TAXTRONIK_DEPLOY_CHANNEL=source TAXTRONIK_IMAGE_PREFIX=taxtronik \
    DEPLOYMENT_METHOD=standard S3_ACCESS_KEY=wegwerfak S3_SECRET_KEY=wegwerfsk "${G}_VERSION=0.0.0-probe" >"$ANLAGE/.env"
}

# Was app/worker, Portal und API jetzt bekaemen: DV_* fuer die Probe, Listen nach
# $TMP/listen. fibu liest Dateien, die Fassung fuer die Container schreibt die CLI.
# shellcheck disable=SC2016 # wertet cli aus
anlage_lesen() {
  mkdir -p "$TMP/listen"
  cli "$WURZEL" "load_env; ${D}_zugang_laden"'
    for name in KANZLEI: PORTAL:_PORTAL; do
      p="${D^^}${name#*:}"; name="${name%%:*}"
      for paar in TOKEN:SERVICE_TOKEN KID:ACTOR_KEY_ID PRIVAT:ACTOR_PRIVATE_KEY; do
        wert="${p}_${paar#*:}"
        printf "DV_%s_%s=%q\n" "$name" "${paar%%:*}" "${!wert:-}"
      done
    done >"$TMP/zugang.env"
    if [[ "$D" == "tcms" ]]; then
      printf "%s\n" "$TCMS_SERVICE_TOKENS" >"$TMP/listen/tokens"
      printf "%s\n" "$TCMS_ACTOR_PUBLIC_KEYS" >"$TMP/listen/schluessel"
      printf "%s\n" "$TCMS_CODE_SCHLUESSEL" >"$TMP/listen/code"
    else
      fibu_laufzeit_bereitstellen managed
      cat "$FIBU_LAUFZEIT_DIR/fibu-api.dienst-tokens" >"$TMP/listen/tokens"
      cat "$FIBU_LAUFZEIT_DIR/fibu-api.akteur-schluessel" >"$TMP/listen/schluessel"
    fi' >/dev/null
}

# ---------------------------------------------------------------------------
# Dienst
# ---------------------------------------------------------------------------
# Verzeichnis als Volume: Der Runner spricht mit dem Docker-Daemon des Hosts.
geheimnisse_ablegen() {
  docker rm -f -v "$P-fuell" >/dev/null 2>&1 || true
  docker create --name "$P-fuell" --network host -v "$P-geheim:/geheim" "$PG_IMAGE" true >/dev/null
  chmod 0755 "$1"; chmod 0644 "$1"/*
  docker cp "$1/." "$P-fuell:/geheim" >/dev/null
  docker rm -v "$P-fuell" >/dev/null
}

api_starten() {
  docker rm -f -v "$P-api" >/dev/null 2>&1 || true
  if [[ $D == tcms ]]; then
    {
      cat "$TMP/api.env"
      printf 'TCMS_SERVICE_TOKENS=%s\nTCMS_ACTOR_PUBLIC_KEYS=%s\nTCMS_CODE_SCHLUESSEL=%s\n' \
        "$(<"$TMP/listen/tokens")" "$(<"$TMP/listen/schluessel")" "$(<"$TMP/listen/code")"
    } >"$TMP/api-lauf.env"
    docker run -d --name "$P-api" "${IM_NETZ[@]}" --env-file "$TMP/api-lauf.env" \
      -e HOST=127.0.0.1 -e "PORT=$PORT" "$P-api:probe" >/dev/null
  else
    cp "$TMP/listen/tokens" "$TMP/geheim/dienst_tokens"
    cp "$TMP/listen/schluessel" "$TMP/geheim/akteur_schluessel"
    geheimnisse_ablegen "$TMP/geheim"
    docker run -d --name "$P-api" "${IM_NETZ[@]}" -v "$P-geheim:/run/secrets:ro" \
      -e HOST=127.0.0.1 -e "PORT=$PORT" -e DATABASE_URL_DATEI=/run/secrets/datenbank_url \
      -e FIBU_SERVICE_TOKENS_DATEI=/run/secrets/dienst_tokens \
      -e FIBU_ACTOR_PUBLIC_KEYS_DATEI=/run/secrets/akteur_schluessel "$P-api:probe" >/dev/null
  fi
  local _
  for _ in $(seq 1 90); do
    ZUSTAND="$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' "$P-api")"
    [[ $ZUSTAND == 'running healthy' || $ZUSTAND == exited* ]] && return 0
    sleep 1
  done
}

# Kein Log nennt ein Token, auch nicht die Meldung zu einer abgewiesenen Liste.
log_ohne_token() {
  if docker logs "$P-api" 2>&1 | grep -F -f <(tr ',' '\n' <"$TMP/listen/tokens" | sed 's/^.*://') >/dev/null; then
    fehler "$1: Das Log nennt ein Token"
  fi
}

erwarte_gesund() {
  anlage_lesen
  api_starten
  [[ $ZUSTAND == 'running healthy' ]] || {
    docker logs "$P-api" 2>&1 | tail -20 >&2
    fehler "$1: api nicht gesund ($ZUSTAND)"
  }
  local ausgabe
  ausgabe="$(
    set -a
    # shellcheck source=/dev/null
    source "$TMP/zugang.env"
    node "$WURZEL/scripts/ci/dienst-listen-probe.mjs" "$D" "http://127.0.0.1:$PORT"
  )" || fehler "$1: Zugang abgewiesen oder zu weit"
  log_ohne_token "$1"
  melde "$1: gesund, $ausgabe"
}

erwarte_abgewiesen() {
  api_starten
  [[ $ZUSTAND == exited* ]] || fehler "$1: Das Image startet mit dieser Liste ($ZUSTAND)"
  docker logs "$P-api" 2>&1 | grep -Fq "$2" || fehler "$1: Das Image nennt einen anderen Grund"
  log_ohne_token "$1"
  melde "$1: Image bricht den Start ab ($2)"
}

melde "baue $D-api und $D-migrate aus $D@${COMMIT:0:12}"
mkdir "$TMP/kontext" "$TMP/geheim"
(umask 022; git -C "$QUELLE" archive "$COMMIT" | tar -x -C "$TMP/kontext")
for ziel in api migrate; do
  docker build -q --network host --target "$ziel" --build-arg "${G}_VERSION=0.0.0-probe" \
    -t "$P-$ziel:probe" "$TMP/kontext" >/dev/null || fehler "Build $ziel gescheitert"
done

su="$(openssl rand -hex 24)" owner="$(openssl rand -hex 24)" app="$(openssl rand -hex 24)"
url() { printf 'postgresql://%s:%s@127.0.0.1:%s/%s' "$1" "$2" "$PG_PORT" "$D"; }
printf 'POSTGRES_USER=%s\nPOSTGRES_DB=%s\nPOSTGRES_PASSWORD=%s\nPGPORT=%s\n' "$D" "$D" "$su" "$PG_PORT" >"$TMP/db.env"
docker run -d --name "$P-db" --network host --tmpfs /var/lib/postgresql --env-file "$TMP/db.env" \
  "$PG_IMAGE" -c listen_addresses=127.0.0.1 >/dev/null
db_bereit() { docker exec "$P-db" pg_isready -U "$D" -d "$D" -h 127.0.0.1 >/dev/null 2>&1; }
for _ in $(seq 1 60); do db_bereit && break; sleep 1; done
db_bereit || fehler 'PostgreSQL nicht bereit'
if [[ $D == tcms ]]; then
  printf 'TCMS_DB_SUPERUSER_URL=%s\nTCMS_DB_OWNER_URL=%s\nTCMS_DB_OWNER_PASSWORD=%s\nTCMS_DB_APP_PASSWORD=%s\n' \
    "$(url tcms "$su")" "$(url tcms_owner "$owner")" "$owner" "$app" >"$TMP/migrate.env"
  printf 'DATABASE_URL=%s\n' "$(url tcms_app "$app")" >"$TMP/api.env"
  MIGRATE=(--env-file "$TMP/migrate.env")
else
  url fibu "$su" >"$TMP/geheim/superuser_url"
  url fibu_owner "$owner" >"$TMP/geheim/owner_url"
  url fibu_app "$app" >"$TMP/geheim/datenbank_url"
  printf '%s' "$owner" >"$TMP/geheim/owner_passwort"
  printf '%s' "$app" >"$TMP/geheim/app_passwort"
  geheimnisse_ablegen "$TMP/geheim"
  MIGRATE=(-v "$P-geheim:/run/secrets:ro"
    -e FIBU_DB_SUPERUSER_URL_DATEI=/run/secrets/superuser_url -e FIBU_DB_OWNER_URL_DATEI=/run/secrets/owner_url
    -e FIBU_DB_OWNER_PASSWORD_DATEI=/run/secrets/owner_passwort -e FIBU_DB_APP_PASSWORD_DATEI=/run/secrets/app_passwort)
fi
docker run --name "$P-migrate" "${IM_NETZ[@]}" --tmpfs /var/lib/postgresql "${MIGRATE[@]}" \
  "$P-migrate:probe" >"$TMP/migrate.log" 2>&1 || { tail -20 "$TMP/migrate.log" >&2; fehler 'migrate gescheitert'; }

# ---------------------------------------------------------------------------
# Proben
# ---------------------------------------------------------------------------
# Neustart der API durch die heutige CLI als Aktivierung des ausgecheckten Stands.
AKTIVIEREN="_TAXTRONIK_INTERNAL_RELEASE_CONTRACT_STAGED=1; TAXTRONIK_RELEASE_COMMIT=HEAD; ${D}_restart_api"
zugang_der_kanzlei() { grep '^DV_KANZLEI_' "$TMP/zugang.env" | sha256sum; }

neue_anlage bestand
if [[ -n $ALTE_KONSOLE ]]; then
  cli "$ALTE_KONSOLE" "load_env; ${D}_configure_managed" >/dev/null
else
  cli "$WURZEL" "load_env; ${D}_configure_managed; dienst_listen_angleichen $D alt" >/dev/null
fi
anlage_lesen
vorher="$(zugang_der_kanzlei)"
erwarte_abgewiesen 'Bestand ohne Aufrufer' 'hat nicht die Form <aufrufer>:<token>'
cli "$WURZEL" "load_env; ${D}_zugang_laden; $AKTIVIEREN" >/dev/null
erwarte_gesund 'Bestand umgestellt'
[[ "$(zugang_der_kanzlei)" == "$vorher" ]] || fehler 'Die Umstellung hat den Zugang der Kanzlei geaendert'

if cli "$WURZEL" "tcms_sleep() { exit 130; }; cmd_${D}_rotate key --aufrufer portal" >/dev/null 2>&1; then
  fehler 'Die Rotation endete vor der Wartezeit'
fi
[[ "$(cli "$WURZEL" "load_env; ${D}_zugang_laden; dienst_eintraege \"\$${G}_ACTOR_PUBLIC_KEYS\" portal" | tr ',' '\n' | grep -c '')" == 2 ]] || \
  fehler 'Waehrend der Rotation sind nicht zwei Schluessel des Portals gelistet'
erwarte_gesund 'Schluesselrotation des Portals'

neue_anlage neu
cli "$WURZEL" "load_env; ${D}_configure_managed; $AKTIVIEREN" >/dev/null
erwarte_gesund 'neue Anlage'
tr ',' '\n' <"$TMP/listen/tokens" | grep '^kanzlei:' >"$TMP/listen/nur-kanzlei"
mv "$TMP/listen/nur-kanzlei" "$TMP/listen/tokens"
erwarte_abgewiesen 'Portal ohne Token' 'Aufrufer ohne Dienst-Token'
melde "Listen der CLI gelten bei $D@${COMMIT:0:12}"
