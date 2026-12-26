#!/usr/bin/env bash
# =============================================================================
# ./taxtronik fibu restore gegen ein echtes PostgreSQL 18 (FP-L1-N02,
# FP-G2-N02): Vorsicherung, Rollen, Anlegen, pg_restore und der Tausch der
# Datenbanken laufen wirklich; ersetzt sind Containerstart, Migrationslaeufer
# und S3-Upload. Regel: Ein Abbruch an jeder Stelle laesst den bisherigen
# Stand unversehrt oder ist am Merker FIBU_RESTORE_STATE als unfertig
# erkennbar; Strg-C, kill und Verbindungsabbruch beenden den Restore und
# raeumen auf; waehrend eines Restores bucht niemand und laeuft kein zweiter
# Vorgang. Nur eine fehlende oder leere Datenbank ersetzt er ohne Sicherung,
# jede andere erst nach ausdruecklicher Bestaetigung.
#
# Server: ein WEGWERF-Server ueber PGHOST/PGPORT/PGUSER/PGPASSWORD (der Test
# legt dort die Datenbanken fibu* und die Rollen fibu, fibu_owner, fibu_app an
# und entfernt sie wieder; gibt es sie schon, bricht er ab) oder, ohne PGHOST,
# ein eigener Cluster aus initdb/pg_ctl der Version 18.
# Nicht Teil von `pnpm test:ops` (braucht den Server); laeuft im CI-Job
# `restore` gegen dessen PostgreSQL-Service. Von Hand:
#   bash scripts/tests/fibu-restore-postgres.test.sh
# =============================================================================
set -euo pipefail

PG_TEST_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck disable=SC1090 # Hilfen der bestehenden Suite, ohne deren Testlauf
source <(sed -e '/^run_test test_/,$d' \
  -e "s|^REPO_ROOT=.*|REPO_ROOT=\"$PG_TEST_ROOT\"|" "$PG_TEST_ROOT/scripts/tests/ops-fibu.test.sh")

# ---------------------------------------------------------------------------
# Server
# ---------------------------------------------------------------------------
PG_DIR=""
PG_FREMD=0
als_postgres() {
  if [[ "$(id -u)" == "0" ]]; then runuser -u postgres -- "$@"; else "$@"; fi
}

sql() { psql -X -q -tA -v ON_ERROR_STOP=1 -U fibu -d "$1" -c "$2" </dev/null; }

datenbanken_entfernen() {
  local name
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    psql -X -q -U fibu -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$name\" WITH (FORCE)" </dev/null >/dev/null
  done < <(sql postgres "SELECT datname FROM pg_database WHERE datname LIKE 'fibu%'")
}

aufraeumen() {
  if (( PG_FREMD == 1 )); then
    datenbanken_entfernen || true
    psql -X -q -d postgres -c 'DROP ROLE IF EXISTS fibu_owner, fibu_app, fibu' </dev/null >/dev/null 2>&1 || true
  elif [[ -n "$PG_DIR" ]]; then
    als_postgres "$PG_BIN/pg_ctl" -D "$PG_DIR/daten" -m immediate stop >/dev/null 2>&1 || true
    rm -rf -- "$PG_DIR"
  fi
  rm -rf -- "$TMP_DIR"
}
trap aufraeumen EXIT

if [[ -n "${PGHOST:-}" ]]; then
  [[ "$(psql -X -q -tA -d postgres -c "SELECT (SELECT count(*) FROM pg_database WHERE datname LIKE 'fibu%') + (SELECT count(*) FROM pg_roles WHERE rolname LIKE 'fibu%')" </dev/null)" == "0" ]] || \
    { echo "Abbruch: Der Server enthaelt schon fibu-Datenbanken oder -Rollen; nur mit einem Wegwerf-Server ausfuehren." >&2; exit 2; }
  PG_FREMD=1
  # Gleiches Passwort wie der Wegwerf-Nutzer: psql/pg_dump nutzen PGPASSWORD.
  printf "CREATE ROLE fibu SUPERUSER LOGIN PASSWORD '%s';\n" "${PGPASSWORD:-}" | \
    psql -X -q -d postgres -v ON_ERROR_STOP=1
else
  PG_BIN="${PG_BIN:-}"
  if [[ -z "$PG_BIN" ]]; then
    for PG_BIN in /usr/lib/postgresql/18/bin "$(dirname "$(command -v initdb || printf '/fehlt/initdb')")"; do
      [[ -x "$PG_BIN/initdb" ]] && break
    done
  fi
  [[ -x "$PG_BIN/initdb" && "$("$PG_BIN/initdb" --version)" == *" 18."* ]] || \
    { echo "Abbruch: weder PGHOST eines Wegwerf-Servers noch initdb der Version 18 (PG_BIN) gefunden." >&2; exit 2; }
  PG_DIR="$(mktemp -d)"
  [[ "$(id -u)" != "0" ]] || chown postgres "$PG_DIR"
  als_postgres "$PG_BIN/initdb" -D "$PG_DIR/daten" -U fibu --auth=trust --encoding=UTF8 --locale=C >/dev/null
  als_postgres "$PG_BIN/pg_ctl" -D "$PG_DIR/daten" -l "$PG_DIR/log" -w \
    -o "-c listen_addresses='' -c unix_socket_directories=$PG_DIR -c fsync=off" start >/dev/null
  export PGHOST="$PG_DIR" PGPORT=5432
fi

# ---------------------------------------------------------------------------
# Hilfen
# ---------------------------------------------------------------------------
# docker exec laeuft als derselbe Befehl gegen den Testserver. ABBRUCH
# (vor|nach:<Muster der Befehlszeile bzw. des SQL-Texts>) beendet die CLI an
# dieser Stelle hart (SIGKILL wie bei Stromausfall oder OOM). UNTERBRECHUNG
# (<Signal>:vor|nach:<Muster>) sendet das Signal dort einmal an die ganze
# Prozessgruppe wie Strg-C im Terminal; das laufende Programm endet daraufhin
# selbst mit Exit 1 wie die docker-CLI (bash wertet das ohne trap als
# gewoehnlichen Fehler); HUP und INT kommen im Aufraeumen ein zweites Mal.
# HALT (<Muster>): wartet nach dieser Stelle, bis weiter() den Lauf freigibt.
# VOLL=1: kein Platz fuer Dumps in Dateien. SERVER_WEG=1: ab pg_dump antwortet
# der Server nicht mehr. VON_HAND=<Muster>: Nach dieser Stelle startet jemand
# fibu-api (docker start) und bucht. MIGRATION_RC: Exit-Code von fibu-migrate.
pg_docker_stub() {
  cat <<'STUB'
LAUF_PID="$BASHPID"
abbruch() {
  [[ -n "${ABBRUCH:-}" && "$1" == "${ABBRUCH%%:*}" && "$2" == *"${ABBRUCH#*:}"* ]] || return 0
  printf 'ABBRUCH %s\n' "$ABBRUCH" >>"$CALLS"
  kill -KILL "$LAUF_PID"
  exit 137
}
unterbrechung() {
  [[ -n "${UNTERBRECHUNG:-}" ]] || return 1
  local signal="${UNTERBRECHUNG%%:*}" stelle="${UNTERBRECHUNG#*:}"
  [[ "$1" == "${stelle%%:*}" && "$2" == *"${stelle#*:}"* && ! -e "$CALLS.unterbrochen" ]] || return 1
  : >"$CALLS.unterbrochen"
  printf 'UNTERBRECHUNG %s\n' "$UNTERBRECHUNG" >>"$CALLS"
  if [[ "$stelle" == "vor:CREATE DATABASE" ]]; then
    # Das psql im Container laeuft weiter und legt die Datenbank an, sobald der
    # Test es freigibt (nachzuegler_abwarten).
    PGAPPNAME=nachzuegler setsid psql -X -q -U fibu -d postgres \
      -c "DO \$\$ BEGIN WHILE NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'nachzuegler_frei') AND clock_timestamp() < now() + interval '5 min' LOOP PERFORM pg_sleep(0.05); END LOOP; END \$\$ /* fibu_restore_neu */" \
      -c 'CREATE DATABASE fibu_restore_neu' </dev/null >/dev/null 2>&1 &
    until [[ "$(sql postgres "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'nachzuegler' AND query LIKE 'DO %'")" == 1 ]]; do sleep 0.05; done
  fi
  bash -c 'trap "exit 1" HUP INT TERM; kill -s "$1" 0; sleep 10' _ "$signal"
  return 0
}
zweites_signal() {
  [[ -e "$CALLS.unterbrochen" && "${UNTERBRECHUNG:-}" =~ ^(HUP|INT): && "$1" == *"DROP DATABASE IF EXISTS fibu_restore_neu"* ]] || return 0
  printf 'ZWEITES SIGNAL\n' >>"$CALLS"
  kill -s "${UNTERBRECHUNG%%:*}" 0
}
halt() {
  [[ -n "${HALT:-}" && "$1" == *"$HALT"* && ! -e "$CALLS.halt" ]] || return 0
  : >"$CALLS.halt"
  local frist=$((SECONDS + 60))
  until [[ -e "$CALLS.weiter" ]] || (( SECONDS > frist )); do sleep 0.1; done
}
docker() {
  local eingabe=/dev/null rc=0 text
  case "$1" in
    inspect)
      case "$*" in
        *State.Running*fibu-db) printf 'true' ;;
        *State.Running*fibu-api) [[ ! -e "$CALLS.api-laeuft" ]] || printf 'true' ;;
        *Health*) printf 'healthy' ;;
      esac
      return 0 ;;
    exec) ;;
    *)
      printf 'docker %s\n' "$*" >>"$CALLS"
      if unterbrechung vor "docker $*"; then return 1; fi
      case "$*" in stop*fibu-api) rm -f -- "$CALLS.api-laeuft" ;; wait*) printf '%s' "${MIGRATION_RC:-0}" ;; esac
      return 0 ;;
  esac
  shift
  if [[ "$1" == "-i" ]]; then eingabe=/dev/stdin; shift; fi
  shift
  text="$*"
  if [[ "$eingabe" == /dev/stdin && "$1" == psql ]]; then
    eingabe="$(mktemp "$TMP_DIR/sql.XXXXXX")"
    cat >"$eingabe"
    text+=" $(cat "$eingabe")"
  fi
  # Passwoerter der Rollen stehen im SQL-Text: nur die Kommandozeile protokollieren.
  printf 'exec %s\n' "$*" >>"$CALLS"
  abbruch vor "$text"
  zweites_signal "$text"
  if unterbrechung vor "$text"; then return 1; fi
  if [[ "${SERVER_WEG:-}" == 1 && ( "$1" == pg_dump || -e "$CALLS.server-weg" ) ]]; then
    : >"$CALLS.server-weg"
    echo 'connection to server failed: No such file or directory' >&2
    return 1
  fi
  if [[ "${VOLL:-}" == 1 && "$1" == pg_dump && ! /dev/stdout -ef /dev/null ]]; then
    "$@" <"$eingabe" | head -c 512 || true
    echo 'write /dev/stdout: no space left on device' >&2
    return 1
  fi
  "$@" <"$eingabe" || rc=$?
  halt "$text"
  if [[ "$text" == *RENAME* && ( -s "$FIBU_LAUFZEIT_DIR/fibu-api.db-url" || -s "$FIBU_LAUFZEIT_DIR/fibu-worker.db-url" ) ]]; then
    printf 'VERBINDUNG BEIM TAUSCH\n' >>"$CALLS"
  fi
  if [[ -n "${VON_HAND:-}" && "$text" == *"$VON_HAND"* && ! -e "$CALLS.von-hand" ]]; then
    : >"$CALLS.von-hand"
    : >"$CALLS.api-laeuft"
    psql -X -q -U fibu -d fibu -c "INSERT INTO public.fibu_journal_entry VALUES (100001, 'Musterbuchung waehrend des Restores')" </dev/null
  fi
  abbruch nach "$text"
  if unterbrechung nach "$text"; then return 1; fi
  return "$rc"
}
compose() {
  printf 'compose %s\n' "$*" >>"$CALLS"
  case "$*" in *--force-recreate*fibu-api*|*--force-recreate*fibu-worker*)
    [[ ! -e "$FIBU_RESTORE_STATE" ]] || printf 'DIENST TROTZ MERKER %s\n' "$*" >>"$CALLS" ;;
  esac
  abbruch vor "compose $*"
  halt "compose $*"
  if unterbrechung vor "compose $*"; then return 1; fi
  if unterbrechung nach "compose $*"; then return 1; fi
}
prepare_backup_host_dir() { mkdir -p "$BACKUP_HOST_DIR"; }
ensure_s3_ready_for_backup() { :; }
upload_fibu_backup() { printf 'upload %s\n' "$(basename "$1")" >>"$CALLS"; }
STUB
}

# Vereinfachtes Schema: nur die Tabellen, an denen CLI und Probe den Stand
# erkennen (Namen wie in den Migrationen von fibu).
bestand_anlegen() {
  local db="$1" zeilen="$2" kid="$3"
  psql -X -q -U fibu -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $db OWNER fibu TEMPLATE template0" </dev/null
  psql -X -q -U fibu -d "$db" -v ON_ERROR_STOP=1 >/dev/null <<SQL
CREATE TABLE public._prisma_migrations (id text PRIMARY KEY);
INSERT INTO public._prisma_migrations VALUES ('20261216200000_basis');
CREATE TABLE public.fibu_audit_seal (tenant_id int, client_id int, seal_sequence int, key_id text, created_at timestamptz DEFAULT now());
CREATE TABLE public.fibu_audit_seal_timestamp (tenant_id int, client_id int, seal_sequence int);
INSERT INTO public.fibu_audit_seal VALUES (1, 1, 1, '$kid');
CREATE TABLE public.fibu_journal_entry (id int PRIMARY KEY, text text) WITH (autovacuum_enabled = false);
INSERT INTO public.fibu_journal_entry SELECT n, md5(n::text) || repeat(md5((n * 7)::text), 6) FROM generate_series(1, $zeilen) n;
SQL
}

leere_datenbank() {
  datenbanken_entfernen
  psql -X -q -U fibu -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE fibu OWNER fibu TEMPLATE template0' </dev/null
}

buchungen() { sql fibu 'SELECT count(*) FROM public.fibu_journal_entry' 2>/dev/null || printf 'keine'; }
datenbanken() { sql postgres "SELECT coalesce(string_agg(datname, ' ' ORDER BY datname), '') FROM pg_database WHERE datname LIKE 'fibu%'"; }

pruefsumme() { ( cd "$(dirname "$1")" && sha256sum -- "$(basename "$1")" >"$(basename "$1").sha256" ); }

# Vorlage fuer alle Tests (einmal, Schluesselerzeugung ist langsam): .env,
# Ablage und Dumps ausserhalb der Sicherungsablage. GUT: 2000 Buchungen;
# KAPUTT: im Datenteil abgeschnitten, Inhaltsverzeichnis lesbar, Pruefsumme
# passend.
VORLAGE="$TMP_DIR/vorlage"
vorlage_anlegen() {
  local gut="$VORLAGE/dumps/gut.dump" kaputt="$VORLAGE/dumps/kaputt.dump" aktiv
  mkdir -p "$VORLAGE/dumps"
  SECRETS_DIR="$VORLAGE/geheim" managed_env "$VORLAGE/env"
  aktiv="$("$NODE_BIN" -e "$FIBU_NODE_RING" pruefen <"$VORLAGE/geheim/siegel-schluesselring.json" | head -n1)"
  printf '%s' "$aktiv" >"$VORLAGE/aktiv"
  bestand_anlegen fibu_quelle 2000 "$aktiv"
  pg_dump -U fibu -d fibu_quelle --format=custom --compress=6 >"$gut" </dev/null
  datenbanken_entfernen
  head -c $(( $(wc -c <"$gut") - 20000 )) "$gut" >"$kaputt"
  pruefsumme "$gut"; pruefsumme "$kaputt"
  pg_restore --list <"$kaputt" >/dev/null || test_fail "Testaufbau: Inhaltsverzeichnis des gekuerzten Dumps ist nicht lesbar"
  if pg_restore --data-only -f /dev/null <"$kaputt" 2>/dev/null; then test_fail "Testaufbau: gekuerzter Dump hat noch alle Daten"; fi
}

# Eigene Kopie der Vorlage und ein Server ohne fibu-Datenbanken.
testumgebung() {
  T="$TMP_DIR/$1"
  cp -a -- "$VORLAGE" "$T"
  export ENV_DATEI="$T/env" OUT="$T/out" CALLS="$T/calls" SECRETS_DIR="$T/geheim" BACKUP_STAMP="$T/stamp" \
    RESTORE_STATE="$T/restore-merker" BACKUP_HOST_DIR="$T/backups" FIBU_VOLUME=da
  GUT="$T/dumps/gut.dump"; KAPUTT="$T/dumps/kaputt.dump"; AKTIV="$(cat "$T/aktiv")"
  : >"$CALLS"
  datenbanken_entfernen
}

cli() { fibu_run "$ENV_DATEI" "$(pg_docker_stub)"'; eval "$1"' "$1" >"$OUT" 2>&1; }
restore() {
  local dump="$1"
  shift
  cli "cmd_fibu_restore --file '$dump' --confirm-overwrite RESTORE_FIBU_DATABASE $*"
}
deploy() { cli 'load_env; start_fibu_for_deploy'; }

# Vorgang im Hintergrund bis zu seinem Haltepunkt (HALT); danach weiter.
bis_zum_halt() {
  local frist=$((SECONDS + 60))
  rm -f -- "$CALLS.halt" "$CALLS.weiter"
  "$@" &
  VORGANG=$!
  until [[ -e "$CALLS.halt" ]]; do
    (( SECONDS < frist )) && kill -0 "$VORGANG" 2>/dev/null || { cat "$OUT" >&2; test_fail "Haltepunkt nicht erreicht: $*"; }
    sleep 0.1
  done
}
weiter() { : >"$CALLS.weiter"; }

assert_abgewiesen() {
  local name="$1"
  shift
  if OUT="$T/zweiter.out" CALLS="$T/zweiter.calls" "$@"; then cat "$T/zweiter.out" >&2; test_fail "$name: zweiter Vorgang lief neben dem ersten"; fi
  assert_contains "$T/zweiter.out" "Ein anderer fibu-Vorgang laeuft"
  if grep -Eq 'pg_|DROP|RENAME|docker stop|fibu-(migrate|api|worker)' "$T/zweiter.calls" 2>/dev/null; then
    cat "$T/zweiter.calls" >&2; test_fail "$name: Seitenwirkung vor der Ablehnung"
  fi
}

# Datenbank unveraendert, kein Merker, kein Rest. $2: Buchungen.
assert_unversehrt() {
  [[ "$(buchungen)" == "$2" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || \
    { cat "$OUT" >&2; test_fail "$1: bisheriger Stand nicht unversehrt ($(buchungen) Buchungen, $(datenbanken))"; }
  assert_contains "$OUT" "Die bisherige fibu-Datenbank ist unveraendert"
}

# Restore in eigener Prozessgruppe, unterbrochen mit <signal> an <stelle>.
# Setzt RC und verlangt, dass danach nur noch aufgeraeumt wird.
unterbrochener_restore() {
  local signal="$1" stelle="$2" code
  code=$((128 + $(kill -l "$signal")))
  : >"$CALLS"
  rm -f -- "$CALLS.unterbrochen"
  RC=0
  set -m
  # Die Shell um die CLI wartet deren Ende ab (trap :), statt am Signal zu sterben.
  ( set +m; trap : HUP INT TERM; UNTERBRECHUNG="$signal:$stelle" restore "$GUT" ) &
  set +m
  wait "$!" 2>/dev/null || RC=$?
  assert_contains "$CALLS" "UNTERBRECHUNG $signal:$stelle"
  if sed '1,/^UNTERBRECHUNG/d' "$CALLS" | grep -Eq '^compose|^docker|pg_restore|pg_dump'; then
    cat "$CALLS" "$OUT" >&2; test_fail "$signal, $stelle: der Restore lief nach dem Abbruch weiter"
  fi
  [[ "$RC" == "$code" ]] || { cat "$OUT" >&2; test_fail "$signal, $stelle: Exit $RC statt $code"; }
  assert_contains "$OUT" "fibu-Restore abgebrochen (SIG$signal)"
  assert_not_contains "$CALLS" "DIENST TROTZ MERKER"
  case "$signal/$stelle" in
    HUP/*"CREATE DATABASE"|HUP/*"pg_restore -U fibu"|HUP/*RENAME|INT/*"CREATE DATABASE"|INT/*"pg_restore -U fibu"|INT/*RENAME)
      assert_contains "$CALLS" "ZWEITES SIGNAL" ;;
  esac
}

# Gibt das psql frei, das nach dem Abbruch im Container weiterlief, und wartet auf
# sein Ende. Hat der Restore es beendet, ist seine Sitzung schon weg; sonst legt es
# fibu_restore_neu jetzt an, gleich wie lange das Aufraeumen gedauert hat. Die Sperre
# des Restores hat es geerbt: Erst wenn sie frei ist, laeuft auch das Programm nicht mehr.
nachzuegler_abwarten() {
  sql postgres 'CREATE TABLE public.nachzuegler_frei ()'
  until [[ "$(sql postgres "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'nachzuegler'")" == 0 ]]; do sleep 0.05; done
  sql postgres 'DROP TABLE public.nachzuegler_frei'
  flock -w 60 "$SECRETS_DIR/sperre" true || test_fail "Testaufbau: das unterbrochene psql endet nicht"
}

assert_deploy_und_sicherung_gesperrt() {
  : >"$CALLS"
  if deploy; then cat "$OUT" >&2; test_fail "$1: deploy startete fibu auf einem unfertigen Stand"; fi
  assert_not_contains "$CALLS" "fibu-migrate"
  assert_not_contains "$CALLS" "fibu-api"
  if cli 'cmd_fibu_backup --zeitplan'; then cat "$OUT" >&2; test_fail "$1: Zeitplan-Sicherung meldete Erfolg"; fi
  assert_not_contains "$CALLS" "upload"
}

# Haelt pg_dump an einer Sperre auf fibu_journal_entry fest und fuehrt dann auf
# dem Server $1 aus ($pid: Sitzung von pg_dump, $PPID: die eigene). kill -9
# beendet alle Sitzungen, der Server laeuft neu an.
server_stoeren() {
  psql -X -q -U fibu -d fibu >/dev/null 2>&1 <<SQL
BEGIN;
LOCK TABLE public.fibu_journal_entry;
DO \$\$ BEGIN
  WHILE NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'pg_dump' AND wait_event_type = 'Lock') LOOP
    PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot();
  END LOOP;
END \$\$;
COPY (SELECT pid FROM pg_stat_activity WHERE application_name = 'pg_dump') TO PROGRAM 'read pid; $1';
SELECT pg_sleep(60);
SQL
}
stoerer_abwarten() {
  until [[ "$(sql fibu "SELECT count(*) FROM pg_locks WHERE relation = 'public.fibu_journal_entry'::regclass AND mode = 'AccessExclusiveLock'")" == "1" ]]; do sleep 0.1; done
}

# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------
# FP-L1-N02: pg_restore scheitert im Datenteil. Der bisherige Stand bleibt die
# Datenbank fibu; Sicherung und deploy arbeiten mit ihm weiter.
test_pg_failed_restore_keeps_the_previous_database() {
  testumgebung kaputter-dump
  bestand_anlegen fibu 6 "$AKTIV"
  if restore "$KAPUTT"; then test_fail "Restore eines abgeschnittenen Dumps meldete Erfolg"; fi
  [[ "$(buchungen)" == "6" ]] || { cat "$OUT" >&2; test_fail "bisheriger Stand verloren: $(buchungen) statt 6 Buchungen"; }
  [[ "$(datenbanken)" == "fibu" ]] || test_fail "Reste nach dem Abbruch: $(datenbanken)"
  [[ ! -e "$RESTORE_STATE" ]] || test_fail "Merker trotz unversehrtem Stand"
  assert_contains "$OUT" "Die bisherige fibu-Datenbank ist unveraendert"
  cli 'cmd_fibu_backup --zeitplan' || { cat "$OUT" >&2; test_fail "Sicherung des unversehrten Stands scheitert"; }
  deploy || { cat "$OUT" >&2; test_fail "deploy mit dem unversehrten Stand scheitert"; }
  restore "$GUT" || { cat "$OUT" >&2; test_fail "Wiederholung mit gueltigem Dump scheitert"; }
  [[ "$(buchungen)" == "2000" && "$(datenbanken)" == "fibu" ]] || test_fail "nach der Wiederholung: $(buchungen) Buchungen, $(datenbanken)"
  pass "FP-L1-N02: a dump that breaks off during pg_restore leaves the previous fibu database untouched (real PostgreSQL 18)"
}

# FP-L1-N02: Neuer Host, leere Datenbank, kein Dump in der Ablage: Nach einem
# gescheiterten Restore sperrt der Merker deploy, Sicherung und doctor.
test_pg_failed_restore_into_an_empty_database_blocks_everything() {
  testumgebung neuer-host
  leere_datenbank
  if restore "$KAPUTT"; then test_fail "Restore eines abgeschnittenen Dumps meldete Erfolg"; fi
  assert_deploy_und_sicherung_gesperrt "nach gescheitertem Restore"
  assert_contains "$OUT" "fibu-Wiederherstellung nicht abgeschlossen"
  [[ ! -e "$BACKUP_STAMP" ]] || test_fail "Erfolgsstempel ohne gueltige Sicherung"
  [[ -f "$RESTORE_STATE" && "$(file_mode "$RESTORE_STATE")" == "600" ]] || test_fail "Merker fehlt oder ist nicht 0600"
  cli '_DOCTOR_ERRS=0; _DOCTOR_WARNS=0; load_env; _doctor_fibu'
  grep -Eq 'FEHLT +FIBU_RESTORE' "$OUT" || { cat "$OUT" >&2; test_fail "doctor meldet den offenen Restore nicht als FEHLT"; }
  restore "$GUT" || { cat "$OUT" >&2; test_fail "Wiederholung mit gueltigem Dump scheitert"; }
  [[ "$(buchungen)" == "2000" && ! -e "$RESTORE_STATE" ]] || test_fail "Wiederholung unvollstaendig"
  deploy || { cat "$OUT" >&2; test_fail "deploy nach gelungenem Restore gesperrt"; }
  pass "FP-L1-N02: after a failed restore into an empty database deploy, backup and doctor refuse until a restore succeeds"
}

# FP-L1-N02: Erststart nur ohne Sicherungsstempel und ohne Dump; ein leerer
# Stand wird nie als Sicherung abgelegt.
test_pg_first_start_needs_the_absence_of_stamp_and_dumps() {
  local fall
  for fall in stempel dump zeitplan vorab; do
    testumgebung "erststart-$fall"
    leere_datenbank
    mkdir -p "$BACKUP_HOST_DIR/fibu-zeitplan" "$BACKUP_HOST_DIR/fibu-pre-restore"
    case "$fall" in
      stempel) printf 'zeit=1700000000\ndatei=x.dump\n' >"$BACKUP_STAMP" ;;
      dump) cp "$GUT" "$BACKUP_HOST_DIR/fibu-db-20260101-000000-abc.dump" ;;
      zeitplan) cp "$GUT" "$BACKUP_HOST_DIR/fibu-zeitplan/fibu-db-20260101-000000-abc.dump" ;;
      vorab) cp "$GUT" "$BACKUP_HOST_DIR/fibu-pre-restore/fibu-db-20260101-000000-abc.dump" ;;
    esac
    assert_deploy_und_sicherung_gesperrt "leere Datenbank mit Beleg ($fall)"
    assert_contains "$OUT" "kein erster Start"
    cli '_DOCTOR_ERRS=0; _DOCTOR_WARNS=0; load_env; _doctor_fibu'
    grep -Eq 'FEHLT +FIBU_DATENBANK' "$OUT" || { cat "$OUT" >&2; test_fail "doctor meldet die leere Datenbank nicht als FEHLT"; }
    assert_not_contains "$OUT" "Schluessel-IDs der Siegel im Ring"
  done
  testumgebung erststart
  leere_datenbank
  cli 'cmd_fibu_backup --zeitplan' || { cat "$OUT" >&2; test_fail "Zeitplan vor dem ersten Start scheitert"; }
  assert_not_contains "$CALLS" "upload"
  [[ ! -e "$BACKUP_STAMP" ]] || test_fail "leerer Stand als Sicherung gestempelt"
  deploy || { cat "$OUT" >&2; test_fail "echter erster Start verweigert"; }
  assert_contains "$CALLS" "fibu-migrate"
  pass "FP-L1-N02: an empty database counts as first start only without backup stamp and dumps, and is never stored as a backup"
}

# FP-L1-N02: Der Zeitplan sicherte frueher auch die leere Datenbank vor dem
# ersten Start. Ein nachweislich leerer Dump und der Stempel, der ihn nennt,
# belegen keine Buecher; jeder andere Dump und jeder andere Stempel schon.
test_pg_empty_old_backup_does_not_block_the_first_start() {
  local fall leer name=fibu-db-20260101-014500-abc.dump
  for fall in leer anderer-stempel echter-dump beschaedigter-dump; do
    testumgebung "altbestand-$fall"
    leere_datenbank
    leer="$BACKUP_HOST_DIR/fibu-zeitplan/$name"
    mkdir -p "${leer%/*}"
    pg_dump -U fibu -d fibu --format=custom --compress=6 >"$leer" </dev/null
    pruefsumme "$leer"
    printf 'zeit=1767231900\ndatei=%s\n' "$name" >"$BACKUP_STAMP"
    case "$fall" in
      anderer-stempel) printf 'zeit=1767231900\ndatei=fibu-db-20260102-014500-abc.dump\n' >"$BACKUP_STAMP" ;;
      echter-dump) cp "$GUT" "$BACKUP_HOST_DIR/fibu-db-20251201-000000-abc.dump" ;;
      beschaedigter-dump) head -c 300 "$GUT" >"$BACKUP_HOST_DIR/fibu-db-20251201-000000-abc.dump" ;;
    esac
    if [[ "$fall" != leer ]]; then
      assert_deploy_und_sicherung_gesperrt "leere Datenbank, $fall"
      assert_contains "$OUT" "kein erster Start"
      continue
    fi
    cli 'cmd_fibu_backup --zeitplan' || { cat "$OUT" >&2; test_fail "Zeitplan vor dem ersten Start scheitert"; }
    assert_not_contains "$CALLS" "upload"
    # Der leere Dump ist keine Wiederherstellung und hinterlaesst keine Sperre.
    if restore "$leer"; then test_fail "leerer Dump eingespielt"; fi
    assert_contains "$OUT" "enthaelt keine fibu-Datenbank"
    [[ ! -e "$RESTORE_STATE" && "$(datenbanken)" == "fibu" ]] || test_fail "leerer Dump: Merker oder Reste ($(datenbanken))"
    : >"$CALLS"
    deploy || { cat "$OUT" >&2; test_fail "leere Altsicherung sperrt den ersten Start"; }
    assert_contains "$CALLS" "fibu-migrate"
    assert_contains "$OUT" "$leer"
  done
  pass "FP-L1-N02: a provably empty old backup and its stamp do not block the first start, any other dump or stamp still does"
}

# FP-L1-N02: bewusster Neubeginn nach einem gescheiterten Restore, Schritte
# wie im Runbook (fibu-betrieb.md, Abschnitt 7, "Erster Start").
test_pg_deliberate_new_start_after_a_failed_restore() {
  local gedacht
  testumgebung neubeginn
  leere_datenbank
  mkdir -p "$BACKUP_HOST_DIR"
  gedacht="$BACKUP_HOST_DIR/fibu-db-20260101-000000-abc.dump"
  cp "$KAPUTT" "$gedacht"; pruefsumme "$gedacht"
  if restore "$gedacht"; then test_fail "Restore eines abgeschnittenen Dumps meldete Erfolg"; fi
  assert_deploy_und_sicherung_gesperrt "vor dem Neubeginn"
  mkdir "$T/weggelegt"
  mv -- "$gedacht" "$gedacht.sha256" "$T/weggelegt/"
  assert_deploy_und_sicherung_gesperrt "Neubeginn ohne Entfernen des Merkers"
  mv -- "$RESTORE_STATE" "$T/weggelegt/"
  : >"$CALLS"
  deploy || { cat "$OUT" >&2; test_fail "Neubeginn nach dem Runbook gesperrt"; }
  assert_contains "$CALLS" "fibu-migrate"
  pass "FP-L1-N02: a deliberate new start works after removing stamp, dumps and the restore marker as documented"
}

# FP-G2-N02: Eine beschaedigte Seite laesst pg_dump scheitern. Mit
# ausdruecklicher Bestaetigung laeuft der Restore trotzdem und hebt die
# beschaedigte Datenbank auf.
test_pg_damaged_database_does_not_prevent_the_restore() {
  local datei rest
  testumgebung beschaedigt
  bestand_anlegen fibu_vorlage 2000 "$AKTIV"
  # Seite 5 auf der Platte ueberschreiben, dann als Dateien kopieren: Die
  # Kopie hat keine Seiten im Puffer, der Schaden wird beim Lesen sichtbar.
  # Autovacuum ist fuer die Tabelle aus: Es aenderte die Seite im Puffer, der
  # naechste Checkpoint schriebe sie heil zurueck, und count(*) laese danach
  # nur noch den Index.
  sql fibu_vorlage 'CHECKPOINT'
  datei="$(sql fibu_vorlage "SELECT pg_relation_filepath('public.fibu_journal_entry')")"
  sql postgres "COPY (SELECT 1) TO PROGRAM 'cat >/dev/null; dd if=/dev/urandom of=$datei bs=8192 seek=5 count=1 conv=notrunc 2>/dev/null'"
  sql postgres 'CREATE DATABASE fibu OWNER fibu TEMPLATE fibu_vorlage STRATEGY file_copy'
  sql postgres 'DROP DATABASE fibu_vorlage'
  [[ "$(buchungen)" == "keine" ]] || test_fail "Testaufbau: Tabelle ist trotz Schaden lesbar"
  if restore "$GUT"; then cat "$OUT" >&2; test_fail "Datenbank ohne Sicherung und ohne Bestaetigung ersetzt"; fi
  assert_unversehrt "ohne Bestaetigung" keine
  assert_contains "$OUT" "--confirm-ohne-sicherung BISHERIGER_STAND_UNGESICHERT"
  if restore "$GUT" --confirm-ohne-sicherung ja; then test_fail "falsches Bestaetigungswort angenommen"; fi
  restore "$GUT" --confirm-ohne-sicherung BISHERIGER_STAND_UNGESICHERT || { cat "$OUT" >&2; test_fail "beschaedigte Datenbank verhindert den Restore"; }
  [[ "$(buchungen)" == "2000" ]] || test_fail "$(buchungen) statt 2000 Buchungen"
  [[ ! -e "$RESTORE_STATE" ]] || test_fail "Merker nach gelungenem Restore"
  rest="$(datenbanken)"
  [[ "$rest" =~ ^fibu\ (fibu_ungesichert_[0-9]{8}t[0-9]{6})$ ]] || test_fail "beschaedigte Datenbank nicht aufgehoben: $rest"
  assert_contains "$OUT" "${BASH_REMATCH[1]}"
  [[ "$(sql "${BASH_REMATCH[1]}" "SELECT to_regclass('public.fibu_journal_entry') IS NOT NULL")" == "t" ]] || test_fail "aufgehobene Datenbank ist leer"
  cli '_DOCTOR_ERRS=0; _DOCTOR_WARNS=0; load_env; _doctor_fibu'
  grep -Eq "WARN +FIBU_DATENBANK_REST .*fibu_ungesichert_" "$OUT" || { cat "$OUT" >&2; test_fail "doctor nennt die aufgehobene Datenbank nicht"; }
  pass "FP-G2-N02: a damaged fibu database no longer blocks a confirmed restore and is kept under another name"
}

# FP-G2-N02: Ob eine gescheiterte Vorabsicherung an einem Schaden liegt, stellt
# die CLI nicht fest. Neustart des Servers waehrend pg_dump, verweigerter
# Zugriff und ein Server, der nicht antwortet, sahen wie ein Schaden aus; der
# Restore ersetzte die gesunde Datenbank und meldete Erfolg.
test_pg_failed_backup_never_replaces_the_previous_database() {
  local fall stoerer rc
  for fall in neustart kein-zugriff server-weg; do
    testumgebung "sicherung-$fall"
    bestand_anlegen fibu 6 "$AKTIV"
    stoerer=""; rc=0
    case "$fall" in
      neustart)
        ( while :; do server_stoeren 'kill -9 $pid' || sleep 0.2; done ) &
        stoerer=$!
        stoerer_abwarten ;;
      kein-zugriff) sql postgres 'ALTER DATABASE fibu ALLOW_CONNECTIONS false' ;;
      server-weg) export SERVER_WEG=1 ;;
    esac
    restore "$GUT" || rc=$?
    unset SERVER_WEG
    if [[ -n "$stoerer" ]]; then
      kill "$stoerer"; wait "$stoerer" 2>/dev/null || true
      until sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE '%pg_sleep%' AND pid <> pg_backend_pid()" >/dev/null 2>&1; do sleep 0.2; done
      assert_contains "$OUT" "server closed the connection unexpectedly"
    fi
    [[ "$rc" == 1 ]] || { cat "$OUT" >&2; test_fail "$fall: Restore ohne Sicherung des bisherigen Stands (Exit $rc, $(datenbanken))"; }
    if [[ "$fall" == kein-zugriff ]]; then
      # Auch mit Bestaetigung bleibt die Datenbank der gueltige Stand, wenn der Dump nichts taugt.
      if restore "$KAPUTT" --confirm-ohne-sicherung BISHERIGER_STAND_UNGESICHERT; then test_fail "abgeschnittener Dump eingespielt"; fi
      assert_not_contains "$OUT" "keinen gueltigen fibu-Stand"
      sql postgres 'ALTER DATABASE fibu ALLOW_CONNECTIONS true'
    fi
    assert_unversehrt "$fall" 6
    restore "$GUT" || { cat "$OUT" >&2; test_fail "$fall: Wiederholung scheitert"; }
    [[ "$(buchungen)" == "2000" && "$(datenbanken)" == "fibu" ]] || test_fail "$fall: Wiederholung unvollstaendig"
  done
  pass "FP-G2-N02: a server restart, a refused connection or a silent server during the backup never replaces the previous database"
}

# FP-G2-N02: Laesst der Schaden den Server beim Lesen abstuerzen, laeuft er nach
# der gescheiterten Sicherung erst wieder an. Der bestaetigte Restore griff
# sofort zu und scheiterte bei jedem Versuch. Die angehaltene Sitzung beendet
# der Server erst nach 5 Sekunden; so lange nimmt er keine Verbindung an.
test_pg_confirmed_restore_waits_until_a_crashed_server_is_back() {
  local stoerer
  testumgebung absturz
  bestand_anlegen fibu 6 "$AKTIV"
  server_stoeren 'kill -STOP $PPID; kill -9 $pid' &
  stoerer=$!
  stoerer_abwarten
  restore "$GUT" --confirm-ohne-sicherung BISHERIGER_STAND_UNGESICHERT || { cat "$OUT" >&2; test_fail "Restore scheitert am Wiederanlauf des Servers"; }
  wait "$stoerer" 2>/dev/null || true
  assert_contains "$OUT" "server closed the connection unexpectedly"
  [[ "$(buchungen)" == "2000" && ! -e "$RESTORE_STATE" ]] || test_fail "Restore unvollstaendig: $(buchungen) Buchungen"
  [[ "$(datenbanken)" =~ ^fibu\ fibu_ungesichert_[0-9]{8}t[0-9]{6}$ ]] || test_fail "ungesicherte Datenbank nicht aufgehoben: $(datenbanken)"
  pass "FP-G2-N02: a confirmed restore waits until a server that crashed while reading the damaged database is back"
}

# FP-G2-N02: Der Server antwortet, die Datenbank fibu nimmt aber keine
# Verbindung an (volle Platte des Servers, Verbindungsgrenze, gesperrt). Das
# belegt keinen Schaden: deploy, Sicherung und doctor rieten trotzdem zum
# Restore, der die gesunde Datenbank ersetzt haette.
test_pg_refused_connection_is_not_a_damaged_database() {
  local fall
  testumgebung kein-zugriff
  bestand_anlegen fibu 6 "$AKTIV"
  sql postgres 'ALTER DATABASE fibu ALLOW_CONNECTIONS false'
  for fall in 'load_env; start_fibu_for_deploy' 'cmd_fibu_backup --zeitplan' \
    '_DOCTOR_ERRS=0; _DOCTOR_WARNS=0; load_env; _doctor_fibu; (( _DOCTOR_ERRS == 0 ))'; do
    : >"$CALLS"
    if cli "$fall"; then cat "$OUT" >&2; test_fail "$fall: Erfolg ohne Zugriff auf die Datenbank"; fi
    assert_contains "$OUT" "not currently accepting connections"
    assert_contains "$OUT" "belegt keinen Schaden"
    assert_not_contains "$OUT" "taxtronik fibu restore"
    assert_not_contains "$CALLS" "fibu-migrate"
  done
  [[ ! -e "$RESTORE_STATE" && ! -e "$BACKUP_STAMP" ]] || test_fail "Merker oder Stempel ohne Zugriff auf die Datenbank"
  sql postgres 'ALTER DATABASE fibu ALLOW_CONNECTIONS true'
  deploy || { cat "$OUT" >&2; test_fail "deploy nach Behebung der Ursache scheitert"; }
  # Dasselbe an der neuen Datenbank ist kein Fehler des Dumps.
  if cli "einspielen_echt() $(declare -f fibu_restore_einspielen | tail -n +2)
      fibu_restore_einspielen() { einspielen_echt \"\$@\"; fibu_db_query 'ALTER DATABASE fibu_restore_neu ALLOW_CONNECTIONS false' postgres; }
      cmd_fibu_restore --file '$GUT' --confirm-overwrite RESTORE_FIBU_DATABASE"; then
    test_fail "Tausch ohne Pruefung der neuen Datenbank"
  fi
  assert_contains "$OUT" "not currently accepting connections"
  assert_not_contains "$OUT" "enthaelt keine fibu-Datenbank"
  assert_unversehrt "neue Datenbank nicht abfragbar" 6
  pass "FP-G2-N02: a fibu database that refuses connections is never reported as damaged, and nothing suggests replacing it"
}

# FP-G2-N02: Auch ein Ende durch set -e (ein unerwartet scheiternder Befehl)
# raeumt auf und nennt den geltenden Stand. bash verwirft lokale Variablen, bevor
# der EXIT-Trap laeuft. Eine volle Platte hinter stdout beendet den Restore nicht.
test_pg_end_by_errexit_cleans_up_and_names_the_state() {
  local fall davor rc
  for fall in ausgabe vorbereiten einspielen tausch; do
    testumgebung "errexit-$fall"
    bestand_anlegen fibu 6 "$AKTIV"
    davor=""
    case "$fall" in
      ausgabe) davor='fibu_restore_dienste_stoppen() { exec >/dev/full; };' ;;
      vorbereiten) davor='fibu_restore_dienste_stoppen() { false; };' ;;
      einspielen) davor="echt() $(declare -f fibu_restore_einspielen | tail -n +2)"$'\n''fibu_restore_einspielen() { echt "$@"; false; };' ;;
      tausch) davor='run_fibu_migrate() { false; };' ;;
    esac
    # Im Hintergrund: In einer Bedingung waere set -e unwirksam. Vor dem Trap
    # nimmt bash auch die Umleitung in cli zurueck, daher eine zweite nach OUT.
    rc=0
    cli "$davor cmd_fibu_restore --file '$GUT' --confirm-overwrite RESTORE_FIBU_DATABASE" 2>>"$OUT" &
    wait "$!" || rc=$?
    assert_not_contains "$OUT" "unbound variable"
    if [[ "$fall" == ausgabe ]]; then
      [[ "$rc" == 0 ]] || { cat "$OUT" >&2; test_fail "$fall: Restore scheitert an seiner Ausgabe"; }
    else
      [[ "$rc" != 0 ]] || { cat "$OUT" >&2; test_fail "$fall: Restore meldete Erfolg"; }
      if [[ "$fall" == tausch ]]; then
        assert_contains "$OUT" "eingesetzt, aber nicht geprueft; fibu bleibt gesperrt (Merker $RESTORE_STATE)"
        assert_deploy_und_sicherung_gesperrt "$fall"
      else
        assert_unversehrt "$fall" 6
      fi
      restore "$GUT" || { cat "$OUT" >&2; test_fail "$fall: Wiederholung scheitert"; }
    fi
    [[ "$(buchungen)" == "2000" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || test_fail "$fall: Restore unvollstaendig"
  done
  pass "FP-G2-N02: a restore ended by errexit cleans up and names the valid state like every other end"
}

# FP-G2-N02: Scheitert nur die Ablage der Vorabsicherung (kein Platz, keine
# Rechte), ist die Datenbank gesund: Der Restore endet, statt sie als
# beschaedigt beiseitezustellen.
test_pg_unusable_backup_store_does_not_replace_a_healthy_database() {
  local fall
  for fall in voll kein-verzeichnis; do
    testumgebung "ablage-$fall"
    bestand_anlegen fibu 6 "$AKTIV"
    mkdir -p "$BACKUP_HOST_DIR"
    case "$fall" in
      voll) export VOLL=1 ;;
      kein-verzeichnis) unset VOLL; : >"$BACKUP_HOST_DIR/fibu-pre-restore" ;;
    esac
    if restore "$GUT"; then cat "$OUT" >&2; test_fail "$fall: Restore ohne Sicherung der gesunden Datenbank ($(buchungen) Buchungen, $(datenbanken))"; fi
    [[ "$(buchungen)" == "6" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || \
      { cat "$OUT" >&2; test_fail "$fall: bisheriger Stand nicht unversehrt ($(buchungen) Buchungen, $(datenbanken))"; }
    assert_contains "$OUT" "$BACKUP_HOST_DIR/fibu-pre-restore"
    assert_contains "$OUT" "Die bisherige fibu-Datenbank ist unveraendert"
    assert_not_contains "$OUT" "beschaedigt"
    unset VOLL
    rm -f -- "$BACKUP_HOST_DIR/fibu-pre-restore" 2>/dev/null || true
    deploy || { cat "$OUT" >&2; test_fail "$fall: unversehrter Stand startet nicht"; }
    restore "$GUT" || { cat "$OUT" >&2; test_fail "$fall: Wiederholung scheitert"; }
    [[ "$(buchungen)" == "2000" && "$(datenbanken)" == "fibu" ]] || test_fail "$fall: Wiederholung unvollstaendig"
  done
  pass "FP-G2-N02: a full or unwritable backup store stops the restore instead of setting the healthy database aside"
}

# FP-G2-N02: Fehlende Datenbank (Abbruch zwischen DROP und CREATE), auch als
# Rest eines unterbrochenen DROP DATABASE (datconnlimit -2).
test_pg_missing_database_does_not_prevent_the_restore() {
  testumgebung fehlt
  assert_deploy_und_sicherung_gesperrt "Datenbank fehlt"
  cli '_DOCTOR_ERRS=0; _DOCTOR_WARNS=0; load_env; _doctor_fibu'
  grep -Eq 'FEHLT +FIBU_DATENBANK' "$OUT" || { cat "$OUT" >&2; test_fail "doctor meldet die fehlende Datenbank nicht als FEHLT"; }
  restore "$GUT" || { cat "$OUT" >&2; test_fail "fehlende Datenbank verhindert den Restore"; }
  [[ "$(buchungen)" == "2000" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || test_fail "Restore unvollstaendig: $(datenbanken)"
  testumgebung ungueltig
  bestand_anlegen fibu 6 "$AKTIV"
  sql postgres "UPDATE pg_database SET datconnlimit = -2 WHERE datname = 'fibu'"
  if restore "$GUT"; then cat "$OUT" >&2; test_fail "ungueltige Datenbank ohne Bestaetigung ersetzt"; fi
  restore "$GUT" --confirm-ohne-sicherung BISHERIGER_STAND_UNGESICHERT || { cat "$OUT" >&2; test_fail "Rest eines unterbrochenen DROP DATABASE verhindert den Restore"; }
  [[ "$(buchungen)" == "2000" && ! -e "$RESTORE_STATE" ]] || test_fail "Restore ueber eine ungueltige Datenbank unvollstaendig"
  pass "FP-G2-N02: a missing or half-dropped fibu database no longer blocks the restore"
}

# FP-G2-N02: Eine offene Sitzung auf template1 liess CREATE DATABASE nach dem
# DROP scheitern.
test_pg_open_template_session_does_not_break_the_restore() {
  local sitzung rc=0
  testumgebung template1
  bestand_anlegen fibu 6 "$AKTIV"
  psql -X -q -U fibu -d template1 -c 'SELECT pg_sleep(120)' </dev/null >/dev/null 2>&1 &
  sitzung=$!
  until [[ "$(sql postgres "SELECT count(*) FROM pg_stat_activity WHERE datname = 'template1'")" == "1" ]]; do sleep 0.2; done
  restore "$GUT" || rc=$?
  sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'template1'" >/dev/null
  wait "$sitzung" 2>/dev/null || true
  [[ "$rc" == "0" && "$(buchungen)" == "2000" ]] || { cat "$OUT" >&2; test_fail "Restore bei offener Sitzung auf template1: rc $rc, $(buchungen) Buchungen"; }
  pass "FP-G2-N02: an open session on template1 cannot leave the installation without a fibu database"
}

# Zwei Restores teilten sich fibu_restore_neu: Der zweite loeschte und tauschte
# die Datenbank, die der erste gerade pruefte. Ein deploy startete fibu-api
# zwischen Sicherung und Tausch; dessen Buchungen gingen verloren.
test_pg_only_one_operation_at_a_time() {
  local zeitplan
  testumgebung gleichzeitig
  bestand_anlegen fibu 6 "$AKTIV"
  HALT='pg_restore -U fibu' bis_zum_halt restore "$GUT"
  assert_abgewiesen "zweiter Restore" restore "$GUT"
  assert_abgewiesen "deploy" cli 'load_env; configure_fibu_for_env; start_fibu_for_deploy'
  # Die Sicherung wartet, statt den Lauf der Nacht ausfallen zu lassen.
  OUT="$T/zeitplan.out" CALLS="$T/zeitplan.calls" cli 'cmd_fibu_backup --zeitplan' &
  zeitplan=$!
  until grep -Fq "warte hoechstens 30 min" "$T/zeitplan.out" 2>/dev/null; do sleep 0.1; done
  weiter
  wait "$VORGANG" || { cat "$OUT" >&2; test_fail "Restore neben abgewiesenen Vorgaengen scheitert"; }
  wait "$zeitplan" || { cat "$T/zeitplan.out" >&2; test_fail "wartende Sicherung scheitert"; }
  [[ "$(buchungen)" == "2000" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || test_fail "Restore unvollstaendig: $(buchungen) Buchungen, $(datenbanken)"
  assert_contains "$T/zeitplan.calls" "upload"
  # Umgekehrt: deploy laeuft und hat noch nicht gesichert.
  HALT='fibu-db' bis_zum_halt cli 'load_env; configure_fibu_for_env; start_fibu_for_deploy'
  assert_abgewiesen "Restore waehrend deploy" restore "$GUT"
  weiter
  wait "$VORGANG" || { cat "$OUT" >&2; test_fail "deploy neben abgewiesenem Restore scheitert"; }
  pass "a second restore or a deploy never runs during a restore, a scheduled backup waits for it"
}

# Ein Start von Hand kennt die Sperre nicht.
test_pg_service_started_by_hand_stops_the_restore() {
  testumgebung von-hand
  bestand_anlegen fibu 6 "$AKTIV"
  if VON_HAND='pg_restore -U fibu' restore "$GUT"; then cat "$OUT" >&2; test_fail "Tausch trotz laufender fibu-api: $(buchungen) Buchungen, die neue ist verloren"; fi
  assert_unversehrt "fibu-api von Hand gestartet" 7
  [[ ! -e "$CALLS.api-laeuft" ]] || test_fail "fibu-api laeuft nach dem Abbruch weiter"
  # Der bisherige Stand gilt weiter: Seine Dienste bekommen die Verbindung zurueck.
  [[ -s "$T/geheim.betrieb/fibu-laufzeit/fibu-api.db-url" ]] || test_fail "keine Datenbankverbindung trotz unversehrtem Stand"
  pass "a service started by hand during the restore stops it before the swap, no booking is lost"
}

# FP-G2-N02 (R3): Startet jemand fibu-api erst nach der Pruefung vor dem Tausch,
# blieb sie nach einem Abbruch hinter dem offenen Merker mit der ungeprueften
# Datenbank verbunden; ihre Buchungen verwirft der verlangte zweite Restore.
test_pg_service_started_by_hand_never_stays_behind_the_marker() {
  local ausgang signal rc soll
  for ausgang in bestand leer; do
    for signal in "" INT TERM; do
      rc=0; soll=1; [[ -z "$signal" ]] || soll=$((128 + $(kill -l "$signal")))
      testumgebung "von-hand-spaeter-$ausgang-$signal"
      if [[ "$ausgang" == bestand ]]; then bestand_anlegen fibu 6 "$AKTIV"; else leere_datenbank; fi
      # Ohne Signal scheitert die Migration.
      set -m
      ( set +m; trap : INT TERM; VON_HAND=RENAME MIGRATION_RC=1 UNTERBRECHUNG="${signal:+$signal:vor:docker wait}" restore "$GUT" ) &
      set +m
      wait "$!" 2>/dev/null || rc=$?
      [[ "$rc" == "$soll" && -e "$CALLS.von-hand" && -e "$RESTORE_STATE" ]] || { cat "$OUT" >&2; test_fail "Testaufbau: $ausgang/$signal, Exit $rc"; }
      [[ ! -e "$CALLS.api-laeuft" ]] || { cat "$OUT" >&2; test_fail "$ausgang/$signal: fibu-api laeuft hinter dem offenen Merker weiter"; }
      assert_contains "$OUT" "Von Hand gestartet: taxtronik-fibu-api"
      assert_not_contains "$CALLS" "VERBINDUNG BEIM TAUSCH"
      restore "$GUT" || { cat "$OUT" >&2; test_fail "$ausgang/$signal: Wiederholung scheitert"; }
      [[ "$(buchungen)" == "2000" && ! -e "$RESTORE_STATE" ]] || test_fail "$ausgang/$signal: Wiederholung unvollstaendig"
    done
  done
  pass "FP-G2-N02: a service started by hand after the swap is stopped with the abort, and at the swap no service still finds a connection"
}

# Nach dem Tausch gibt es keinen bisherigen Stand, auf dem fibu weiterliefe;
# doctor nennt den Restore, nicht `fibu setup`, als Weg.
test_pg_failed_migration_after_the_swap_names_the_restore() {
  testumgebung migration
  bestand_anlegen fibu 6 "$AKTIV"
  if MIGRATION_RC=1 deploy; then test_fail "deploy trotz gescheiterter Migration"; fi
  assert_contains "$OUT" "bleiben auf dem bisherigen Stand"
  if MIGRATION_RC=1 restore "$GUT"; then test_fail "Restore trotz gescheiterter Migration"; fi
  assert_contains "$OUT" "fibu-migrate fehlgeschlagen (Exit 1)"
  assert_contains "$OUT" "eingesetzt, aber nicht geprueft; fibu bleibt gesperrt (Merker $RESTORE_STATE)"
  assert_not_contains "$OUT" "bisherigen Stand"
  assert_deploy_und_sicherung_gesperrt "nach gescheiterter Migration"
  cli '_DOCTOR_ERRS=0; _DOCTOR_WARNS=0; load_env; _doctor_fibu'
  grep -Eq 'FEHLT +FIBU_RESTORE' "$OUT" || { cat "$OUT" >&2; test_fail "doctor meldet den offenen Restore nicht"; }
  assert_not_contains "$OUT" "ist veraltet"
  restore "$GUT" || { cat "$OUT" >&2; test_fail "Wiederholung scheitert"; }
  pass "a failed migration after the swap and doctor point to the restore marker, not to the previous state"
}

# FP-L1-N02/FP-G2-N02: harter Abbruch an jeder Stelle, je einmal ueber einem
# gueltigen Stand und ueber einer leeren Datenbank.
test_pg_abort_at_every_step_is_safe_or_marked() {
  local stelle ausgang stand
  for ausgang in bestand leer; do
    for stelle in 'vor:pg_dump' 'nach:pg_dump' 'vor:CREATE ROLE' 'vor:CREATE DATABASE' 'nach:CREATE DATABASE' \
      'vor:pg_restore -U fibu' 'nach:pg_restore -U fibu' 'vor:RENAME' 'nach:RENAME' \
      'vor:compose --profile fibu up -d --no-deps fibu-migrate' 'vor:fibu-api' 'vor:gexec'; do
      [[ "$ausgang/$stelle" != leer/*pg_dump ]] || continue
      testumgebung "abbruch-$ausgang-${stelle//[^A-Za-z_]/-}"
      if [[ "$ausgang" == bestand ]]; then bestand_anlegen fibu 6 "$AKTIV"; else leere_datenbank; fi
      if ABBRUCH="$stelle" restore "$GUT" 2>/dev/null; then cat "$OUT" >&2; test_fail "$ausgang, $stelle: Abbruch nicht ausgeloest"; fi
      assert_contains "$CALLS" "ABBRUCH $stelle"
      stand="$(buchungen)"
      if [[ "$ausgang" == bestand && "$stand" == "6" && ! -e "$RESTORE_STATE" ]]; then
        deploy || { cat "$OUT" >&2; test_fail "$ausgang, $stelle: unversehrter Stand startet nicht"; }
      elif [[ "$stelle" =~ ^vor:(fibu-api|gexec)$ && "$stand" == "2000" && ! -e "$RESTORE_STATE" ]]; then
        # Geprueft und freigegeben, bevor fibu-api startet; es fehlen nur der
        # Dienststart und das Loeschen der bisherigen Datenbank.
        deploy || { cat "$OUT" >&2; test_fail "$ausgang, $stelle: gepruefter Stand startet nicht"; }
      elif [[ -e "$RESTORE_STATE" ]]; then
        assert_deploy_und_sicherung_gesperrt "$ausgang, $stelle"
      else
        test_fail "$ausgang, $stelle: Stand $stand ohne Merker"
      fi
      restore "$GUT" || { cat "$OUT" >&2; test_fail "$ausgang, $stelle: Wiederholung scheitert"; }
      [[ "$(buchungen)" == "2000" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || \
        test_fail "$ausgang, $stelle: nach der Wiederholung $(buchungen) Buchungen, Datenbanken $(datenbanken)"
    done
  done
  pass "FP-L1-N02/FP-G2-N02: a hard abort at any step keeps the previous database or leaves the marker, and a repeated restore succeeds"
}

# FP-G2-N02: Strg-C, kill und Verbindungsabbruch beenden den Restore an jeder
# Stelle. Vor dem Tausch gilt der bisherige Stand ohne Reste weiter, danach
# steht der Merker, bis der neue Stand geprueft ist.
test_pg_signal_ends_the_restore_at_every_step() {
  local fall signal stelle ausgang stand
  local -a stellen=('vor:docker stop --time 60 taxtronik-fibu-api' 'vor:pg_restore --list' 'vor:pg_dump' 'nach:pg_dump'
    'vor:CREATE ROLE' 'vor:CREATE DATABASE' 'nach:CREATE DATABASE' 'vor:pg_restore -U fibu' 'nach:pg_restore -U fibu'
    'vor:RENAME' 'nach:RENAME' 'vor:compose --profile fibu up -d --no-deps fibu-migrate' 'vor:docker wait'
    'vor:--force-recreate --wait --wait-timeout 180 fibu-api' 'nach:--force-recreate --wait --wait-timeout 180 fibu-api'
    'vor:gexec' 'nach:--force-recreate fibu-worker')
  local -a faelle=()
  for stelle in "${stellen[@]}"; do faelle+=("INT|bestand|$stelle"); done
  for stelle in "${stellen[@]:7:4}"; do faelle+=("INT|leer|$stelle"); done
  # HUP nicht an "docker wait": Es laeuft in $(...), und bash reicht SIGHUP von
  # dort an die geerbte Jobliste weiter, hier also an den Test selbst.
  for signal in HUP TERM; do
    for stelle in 'vor:pg_dump' 'nach:pg_restore -U fibu' 'nach:RENAME' 'vor:compose --profile fibu up -d --no-deps fibu-migrate'; do
      faelle+=("$signal|bestand|$stelle")
    done
  done
  for fall in "${faelle[@]}"; do
    IFS='|' read -r signal ausgang stelle <<<"$fall"
    testumgebung "signal-$signal-$ausgang-${stelle//[^A-Za-z_]/-}"
    if [[ "$ausgang" == bestand ]]; then bestand_anlegen fibu 6 "$AKTIV"; else leere_datenbank; fi
    unterbrochener_restore "$signal" "$stelle"
    stand="$(buchungen)"
    case "$ausgang/$stelle" in
      bestand/*"--wait-timeout 180 fibu-api"|bestand/*gexec|bestand/*fibu-worker)
        [[ "$stand" == "2000" && ! -e "$RESTORE_STATE" ]] || test_fail "$fall: Stand $stand, Merker $([[ -e "$RESTORE_STATE" ]] && printf ja || printf nein)"
        deploy || { cat "$OUT" >&2; test_fail "$fall: freigegebener Stand startet nicht"; } ;;
      bestand/nach:RENAME|bestand/*fibu-migrate|bestand/*"docker wait")
        [[ "$stand" == "2000" && -e "$RESTORE_STATE" ]] || test_fail "$fall: getauscht, aber Stand $stand ohne Merker"
        assert_deploy_und_sicherung_gesperrt "$fall" ;;
      bestand/*)
        [[ "$stelle" != "vor:CREATE DATABASE" ]] || nachzuegler_abwarten
        [[ "$stand" == "6" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || \
          { cat "$OUT" >&2; test_fail "$fall: bisheriger Stand nicht unversehrt: $stand Buchungen, $(datenbanken)"; }
        assert_contains "$OUT" "Die bisherige fibu-Datenbank ist unveraendert"
        deploy || { cat "$OUT" >&2; test_fail "$fall: unversehrter Stand startet nicht"; } ;;
      leer/*)
        [[ -e "$RESTORE_STATE" ]] || test_fail "$fall: kein gueltiger Stand, aber kein Merker"
        assert_deploy_und_sicherung_gesperrt "$fall" ;;
    esac
    restore "$GUT" || { cat "$OUT" >&2; test_fail "$fall: Wiederholung scheitert"; }
    [[ "$(buchungen)" == "2000" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || \
      test_fail "$fall: nach der Wiederholung $(buchungen) Buchungen, Datenbanken $(datenbanken)"
  done
  pass "FP-G2-N02: SIGINT, SIGTERM and SIGHUP end the restore at every step and leave the previous database, the marker or the released new state"
}

# Folgefehler zu FP-G2-N02: Riss die Verbindung nach dem Start von fibu-api
# ab, blieb der Merker offen, waehrend fibu-api schon buchte; der verlangte
# zweite Restore verwarf diese Buchungen.
test_pg_hangup_after_the_api_start_keeps_new_bookings() {
  testumgebung verbindungsabbruch
  bestand_anlegen fibu 6 "$AKTIV"
  unterbrochener_restore HUP 'nach:--force-recreate --wait --wait-timeout 180 fibu-api'
  sql fibu "INSERT INTO public.fibu_journal_entry VALUES (100000, 'Musterbuchung nach dem Restore')"
  [[ ! -e "$RESTORE_STATE" ]] || test_fail "fibu-api laeuft, aber der Merker verlangt einen zweiten Restore"
  assert_contains "$OUT" "Die fibu-Datenbank ist wiederhergestellt"
  cli 'cmd_fibu_backup --zeitplan' || { cat "$OUT" >&2; test_fail "Sicherung nach dem Verbindungsabbruch gesperrt"; }
  deploy || { cat "$OUT" >&2; test_fail "deploy nach dem Verbindungsabbruch gesperrt"; }
  [[ "$(buchungen)" == "2001" ]] || test_fail "$(buchungen) statt 2001 Buchungen"
  pass "fibu-api never runs behind an open restore marker: bookings after a lost connection stay"
}

# Pruefung vor dem Tausch: Dump einer fremden Datenbank und Siegel, die der
# Ring nicht kennt, ersetzen den bisherigen Stand nicht. Ist der alte Ring
# verloren, geht es nur mit ausdruecklicher Bestaetigung weiter.
test_pg_unusable_dump_is_rejected_before_the_swap() {
  local fremd fremde_siegel
  testumgebung vorpruefung
  bestand_anlegen fibu 6 "$AKTIV"
  sql postgres 'CREATE DATABASE fibu_fremd TEMPLATE template0'
  sql fibu_fremd 'CREATE TABLE andere (id int)'
  bestand_anlegen fibu_alt 40 siegel-verloren
  fremd="$T/dumps/fremd.dump"; fremde_siegel="$T/dumps/siegel.dump"
  pg_dump -U fibu -d fibu_fremd --format=custom >"$fremd" </dev/null
  pg_dump -U fibu -d fibu_alt --format=custom >"$fremde_siegel" </dev/null
  pruefsumme "$fremd"; pruefsumme "$fremde_siegel"
  sql postgres 'DROP DATABASE fibu_fremd'; sql postgres 'DROP DATABASE fibu_alt'
  if restore "$fremd"; then test_fail "Dump ohne fibu-Tabellen eingespielt"; fi
  assert_contains "$OUT" "enthaelt keine fibu-Datenbank"
  [[ "$(buchungen)" == "6" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || test_fail "fremder Dump: bisheriger Stand nicht unversehrt"
  if restore "$fremde_siegel"; then test_fail "Siegel mit unbekanntem Schluessel angenommen"; fi
  assert_contains "$OUT" "siegel-verloren sind mit dem vorhandenen Ring nicht pruefbar"
  [[ "$(buchungen)" == "6" && "$(datenbanken)" == "fibu" && ! -e "$RESTORE_STATE" ]] || test_fail "fremder Ring: bisheriger Stand nicht unversehrt"
  if restore "$fremde_siegel" --confirm-siegel-unpruefbar ja; then test_fail "falsches Bestaetigungswort angenommen"; fi
  restore "$fremde_siegel" --confirm-siegel-unpruefbar ALTE_SIEGEL_NICHT_PRUEFBAR || { cat "$OUT" >&2; test_fail "bestaetigter Restore ohne alten Ring scheitert"; }
  [[ "$(buchungen)" == "40" && ! -e "$RESTORE_STATE" ]] || test_fail "bestaetigter Restore unvollstaendig"
  pass "a dump without fibu tables or with unknown seal keys is rejected before the previous database is touched"
}

vorlage_anlegen
run_test test_pg_failed_restore_keeps_the_previous_database
run_test test_pg_failed_restore_into_an_empty_database_blocks_everything
run_test test_pg_first_start_needs_the_absence_of_stamp_and_dumps
run_test test_pg_empty_old_backup_does_not_block_the_first_start
run_test test_pg_deliberate_new_start_after_a_failed_restore
run_test test_pg_damaged_database_does_not_prevent_the_restore
run_test test_pg_failed_backup_never_replaces_the_previous_database
run_test test_pg_confirmed_restore_waits_until_a_crashed_server_is_back
run_test test_pg_refused_connection_is_not_a_damaged_database
run_test test_pg_end_by_errexit_cleans_up_and_names_the_state
run_test test_pg_unusable_backup_store_does_not_replace_a_healthy_database
run_test test_pg_missing_database_does_not_prevent_the_restore
run_test test_pg_open_template_session_does_not_break_the_restore
run_test test_pg_only_one_operation_at_a_time
run_test test_pg_service_started_by_hand_stops_the_restore
run_test test_pg_service_started_by_hand_never_stays_behind_the_marker
run_test test_pg_failed_migration_after_the_swap_names_the_restore
run_test test_pg_abort_at_every_step_is_safe_or_marked
run_test test_pg_signal_ends_the_restore_at_every_step
run_test test_pg_hangup_after_the_api_start_keeps_new_bookings
run_test test_pg_unusable_dump_is_rejected_before_the_swap

if (( TESTS_FAILED > 0 )); then
  printf '\n%s fibu-restore-postgres tests failed, %s passed:\n' "$TESTS_FAILED" "$TESTS_RUN" >&2
  printf '  not ok - %s\n' "${FAILED_TESTS[@]}" >&2
  exit 1
fi
# Kein Test entfaellt still: Jede Funktion test_pg_* muss bestanden haben.
TESTS_DEFINIERT="$(compgen -A function test_pg_ | wc -l)"
if (( TESTS_RUN != TESTS_DEFINIERT )); then
  printf '\nnur %s von %s fibu-restore-postgres tests ausgefuehrt.\n' "$TESTS_RUN" "$TESTS_DEFINIERT" >&2
  exit 1
fi
printf '\n%s fibu-restore-postgres tests passed.\n' "$TESTS_RUN"
