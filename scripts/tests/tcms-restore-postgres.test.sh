#!/usr/bin/env bash
# =============================================================================
# ./taxtronik tcms restore gegen ein echtes PostgreSQL 18: Vorabsicherung,
# Rollen, Anlegen, pg_restore, Migrationsschritt und Tausch der Datenbanken
# laufen wirklich; ersetzt sind Containerstart, das Image tcms-migrate (hier
# ein kurzes SQL in derselben Datenbank) und der S3-Upload.
#
# Regel: Bis zum Tausch bleibt der bisherige Stand bei jedem Fehler die
# Datenbank tcms. Gab es keinen gueltigen Stand, steht der Merker
# TCMS_RESTORE_STATE, und deploy, update und Sicherung verweigern, bis ein
# Restore gelingt. Strg-C, kill und Verbindungsabbruch beenden den Restore und
# raeumen auf. Eine beschaedigte oder fehlende Datenbank verhindert die
# Wiederherstellung nicht, eine gesunde gilt nie als beschaedigt.
#
# Jeder Aufruf der CLI laeuft als eigener bash-Prozess mit scripts/ops-lib.sh
# (errexit wie in ./taxtronik).
#
# Server: ein WEGWERF-Server der Version 18 ueber PGHOST/PGPORT/PGUSER/
# PGPASSWORD (Superuser). Der Test legt dort die Datenbanken tcms* und die
# Rollen tcms, tcms_owner und tcms_app an und entfernt sie wieder; gibt es sie
# schon, bricht er ab. In CI laeuft er im Job `restore`, nicht in
# `pnpm test:ops`:
#   bash scripts/tests/tcms-restore-postgres.test.sh
# =============================================================================
set -euo pipefail

PG_TEST_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck disable=SC1090 # Hilfen der bestehenden Suite, ohne deren Testlauf
source <(sed -e '/^run_test test_/,$d' \
  -e "s|^REPO_ROOT=.*|REPO_ROOT=\"$PG_TEST_ROOT\"|" "$PG_TEST_ROOT/scripts/tests/ops-tcms.test.sh")
export TMP_DIR

# ---------------------------------------------------------------------------
# Server
# ---------------------------------------------------------------------------
sql() { psql -X -q -tA -v ON_ERROR_STOP=1 -U tcms -d "$1" -c "$2" </dev/null; }

datenbanken_entfernen() {
  local name
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    psql -X -q -U tcms -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$name\" WITH (FORCE)" </dev/null >/dev/null
  done < <(sql postgres "SELECT datname FROM pg_database WHERE datname LIKE 'tcms%'")
}

[[ -n "${PGHOST:-}" ]] || { echo "Abbruch: PGHOST/PGPORT/PGUSER/PGPASSWORD eines Wegwerf-Servers (PostgreSQL 18) setzen." >&2; exit 2; }
[[ "$(psql -X -q -tA -d postgres -c 'SHOW server_version_num' </dev/null)" == 18* ]] || \
  { echo "Abbruch: Der Test braucht PostgreSQL 18 wie tcms-db." >&2; exit 2; }
[[ "$(psql -X -q -tA -d postgres -c "SELECT (SELECT count(*) FROM pg_database WHERE datname LIKE 'tcms%') + (SELECT count(*) FROM pg_roles WHERE rolname LIKE 'tcms%')" </dev/null)" == "0" ]] || \
  { echo "Abbruch: Der Server enthaelt schon tcms-Datenbanken oder -Rollen; nur mit einem Wegwerf-Server ausfuehren." >&2; exit 2; }

aufraeumen() {
  datenbanken_entfernen || true
  psql -X -q -d postgres -c 'DROP ROLE IF EXISTS tcms_owner, tcms_app, tcms' </dev/null >/dev/null 2>&1 || true
  rm -rf -- "$TMP_DIR"
}
trap aufraeumen EXIT
# Gleiches Passwort wie der Wegwerf-Nutzer: psql/pg_dump nutzen PGPASSWORD.
printf "CREATE ROLE tcms SUPERUSER LOGIN PASSWORD '%s';\n" "${PGPASSWORD:-}" | \
  psql -X -q -d postgres -v ON_ERROR_STOP=1

# ---------------------------------------------------------------------------
# Attrappen der CLI
# ---------------------------------------------------------------------------
# docker exec laeuft als derselbe Befehl gegen den Testserver. ABBRUCH
# (vor|nach:<Muster der Befehlszeile bzw. des SQL-Texts>) beendet die CLI an
# dieser Stelle hart (SIGKILL wie bei Stromausfall oder OOM). UNTERBRECHUNG
# (<Signal>:vor|nach:<Muster>) sendet das Signal dort einmal an die ganze
# Prozessgruppe wie Strg-C im Terminal; das laufende Programm endet daraufhin
# selbst mit Exit 1 wie die docker-CLI (bash wertet das ohne trap als
# gewoehnlichen Fehler). ZWEITES=1: dasselbe Signal noch einmal an dieselbe
# Prozessgruppe, waehrend das Aufraeumen die neue Datenbank entfernt; wie die
# docker-CLI faengt der Stellvertreter es trotz geerbtem Ignorieren ab. VOLL=1: kein Platz fuer Dumps in Dateien.
# MIGRATION=fehler: der Migrationsschritt scheitert. API=krank: tcms-api wird
# nicht healthy.
cat >"$TMP_DIR/attrappen.sh" <<'STUB'
# Das Aufraeumen laeuft in einer frischen bash; die Attrappen stehen nur im Speicher.
notfall_funktionen() { declare -f; }
abbruch() {
  [[ -n "${ABBRUCH:-}" && "$1" == "${ABBRUCH%%:*}" && "$2" == *"${ABBRUCH#*:}"* ]] || return 0
  printf 'ABBRUCH %s\n' "$ABBRUCH" >>"$CALLS"
  kill -KILL "$$"
  exit 137
}
unterbrechung() {
  [[ -n "${UNTERBRECHUNG:-}" ]] || return 1
  local signal="${UNTERBRECHUNG%%:*}" stelle="${UNTERBRECHUNG#*:}"
  [[ "$1" == "${stelle%%:*}" && "$2" == *"${stelle#*:}"* && ! -e "$CALLS.unterbrochen" ]] || return 1
  cut -d' ' -f5 "/proc/$$/stat" >"$CALLS.unterbrochen"
  printf 'UNTERBRECHUNG %s\n' "$UNTERBRECHUNG" >>"$CALLS"
  bash -c 'trap "exit 1" HUP INT TERM; kill -s "$1" 0; sleep 10' _ "$signal"
  return 0
}
zweites_signal() {
  [[ -n "${ZWEITES:-}" && -e "$CALLS.unterbrochen" && ! -e "$CALLS.zweites" && "$1" == *"DROP DATABASE IF EXISTS"* ]] || return 0
  : >"$CALLS.zweites"
  SIGNAL="SIG${UNTERBRECHUNG%%:*}" GRUPPE="$(<"$CALLS.unterbrochen")" node -e '
    process.on(process.env.SIGNAL, () => process.exit(1));
    process.kill(-process.env.GRUPPE, process.env.SIGNAL);
    setTimeout(() => setImmediate(() => process.exit(0)), 300);'
}
docker() {
  local eingabe=/dev/null rc=0 text
  case "$1" in
    inspect)
      case "$*" in
        *State.Running*) printf 'true' ;;
        *State.ExitCode*) printf 'exited 0' ;;
        *Health*) printf 'healthy' ;;
        *) [[ "$*" != *tcms-migrate* || -e "$CALLS.migrate" ]] || return 1 ;;
      esac
      return 0 ;;
    volume) printf 'taxtronik_tcms-db-data\n'; return 0 ;;
    exec) ;;
    *)
      printf 'docker %s\n' "$*" >>"$CALLS"
      if unterbrechung vor "docker $*"; then return 1; fi
      case "$*" in
        "wait taxtronik-tcms-migrate") cat "$CALLS.migrate" 2>/dev/null || return 1 ;;
        "rm -f taxtronik-tcms-migrate") rm -f -- "$CALLS.migrate" ;;
      esac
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
  if unterbrechung vor "$text"; then return 1; fi
  zweites_signal "$text" || return 1
  # Volle Platte des Datenbankservers: Die Anmeldung an tcms scheitert schon am
  # Schreiben von pg_internal.init, andere Datenbanken antworten, Neues laesst
  # sich nicht anlegen.
  if [[ "${PLATTE:-}" == voll && ( " $* " == *" -d tcms "* || "$text" == *CREATE* ) ]]; then
    echo 'FATAL:  could not write init file: No space left on device' >&2
    return 1
  fi
  if [[ "${VOLL:-}" == 1 && "$1" == pg_dump && ! /dev/stdout -ef /dev/null ]]; then
    "$@" <"$eingabe" | head -c 512 || true
    echo 'write /dev/stdout: no space left on device' >&2
    return 1
  fi
  "$@" <"$eingabe" || rc=$?
  abbruch nach "$text"
  if unterbrechung nach "$text"; then return 1; fi
  return "$rc"
}
# Kern von tcms-migrate: Rechte und eine ausstehende Migration, in der
# Datenbank, die Compose dem Container nennt.
migrationsschritt() {
  local db="${_TAXTRONIK_INTERNAL_TCMS_MIGRATE_DB:-tcms}"
  printf 'MIGRATION in %s\n' "$db" >>"$CALLS"
  if [[ "${MIGRATION:-}" == fehler ]]; then printf '4\n' >"$CALLS.migrate"; return 0; fi
  printf '0\n' >"$CALLS.migrate"
  psql -X -q -U tcms -d "$db" -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL' || printf '3\n' >"$CALLS.migrate"
BEGIN;
CREATE TABLE IF NOT EXISTS public._prisma_migrations (migration_name text PRIMARY KEY, finished_at timestamptz, rolled_back_at timestamptz);
CREATE TABLE IF NOT EXISTS public."TcmsProgramm" (id int PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public."AuditEvent" (id int PRIMARY KEY, text text);
INSERT INTO public._prisma_migrations VALUES ('20261222000000_neu', now(), NULL) ON CONFLICT DO NOTHING;
COMMIT;
SQL
}
compose() {
  printf 'compose %s\n' "$*" >>"$CALLS"
  abbruch vor "compose $*"
  if unterbrechung vor "compose $*"; then return 1; fi
  case "$*" in
    *"up -d"*tcms-db) [[ "${DBSTART:-}" != fehler ]] || return 1 ;;
    *"up -d"*tcms-migrate) migrationsschritt ;;
    *--force-recreate*tcms-api)
      [[ ! -e "$RESTORE_STATE" ]] || printf 'DIENST TROTZ MERKER %s\n' "$*" >>"$CALLS"
      [[ "${API:-}" != krank ]] || return 1 ;;
  esac
  if unterbrechung nach "compose $*"; then return 1; fi
}
if [[ "${DBSTART:-}" == krank ]]; then tcms_wait_db_healthy() { die "tcms-db nach 120 s nicht healthy."; }; fi
prepare_backup_host_dir() { mkdir -p "$BACKUP_HOST_DIR"; }
ensure_s3_ready_for_backup() { :; }
upload_tcms_backup() { printf 'upload %s\n' "$(basename "$1")" >>"$CALLS"; }
# Images sind vorhanden; der Pin-Guard hat eigene Tests.
ensure_compose_image_pinning() { :; }
STUB

# Ein Aufruf der CLI: eigener Prozess, .env der Testumgebung, nie die echte
# crontab.
cat >"$TMP_DIR/cli.sh" <<'CLI'
#!/usr/bin/env bash
set -euo pipefail
source "$PG_TEST_ROOT/scripts/ops-lib.sh"
ENVFILE="$ENV_DATEI"; STATE="$T/kein-installationsstand"
TCMS_ROTATION_STATE="$T/keine-rotation"; TCMS_CODE_KEY_ROTATION_STATE="$T/keine-code-rotation"
TCMS_BACKUP_STAMP="$BACKUP_STAMP"; TCMS_RESTORE_STATE="$RESTORE_STATE"; TCMS_RESTORE_LOCK="$RESTORE_STATE.lock"
source "$TMP_DIR/crontab.sh"
source "$TMP_DIR/attrappen.sh"
eval "$1"
CLI
fake_crontab_stubs >"$TMP_DIR/crontab.sh"

cli() {
  T="$T" PG_TEST_ROOT="$PG_TEST_ROOT" bash "$TMP_DIR/cli.sh" "$1" >"$OUT" 2>&1
}
restore() { cli "cmd_tcms_restore --file '$1' --confirm-overwrite RESTORE_TCMS_DATABASE"; }
deploy() { cli 'load_env; start_tcms_for_deploy'; }
sicherung() { cli 'cmd_tcms_backup --zeitplan'; }
doctor_lauf() { cli '_DOCTOR_ERRS=0; _DOCTOR_WARNS=0; load_env; _doctor_tcms'; }

# ---------------------------------------------------------------------------
# Hilfen
# ---------------------------------------------------------------------------
# Vereinfachtes Schema: nur die Tabellen, an denen CLI und Probe den Stand
# erkennen (Namen wie in den Migrationen des Tax-CMS).
bestand_anlegen() {
  local db="$1" zeilen="$2"
  psql -X -q -U tcms -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $db OWNER tcms TEMPLATE template0" </dev/null
  psql -X -q -U tcms -d "$db" -v ON_ERROR_STOP=1 >/dev/null <<SQL
CREATE TABLE public._prisma_migrations (migration_name text PRIMARY KEY, finished_at timestamptz, rolled_back_at timestamptz);
INSERT INTO public._prisma_migrations VALUES ('20261019000000_init', now(), NULL);
CREATE TABLE public."TcmsProgramm" (id int PRIMARY KEY);
CREATE TABLE public."AuditEvent" (id int PRIMARY KEY, text text) WITH (autovacuum_enabled = false);
INSERT INTO public."AuditEvent" SELECT n, md5(n::text) || repeat(md5((n * 7)::text), 6) FROM generate_series(1, $zeilen) n;
SQL
}

leere_datenbank() {
  datenbanken_entfernen
  psql -X -q -U tcms -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE tcms OWNER tcms TEMPLATE template0' </dev/null
}

eintraege() { sql "${1:-tcms}" 'SELECT count(*) FROM public."AuditEvent"' 2>/dev/null || printf 'keine'; }
migrationen() { sql tcms 'SELECT count(*) FROM public._prisma_migrations' 2>/dev/null || printf 'keine'; }
datenbanken() { sql postgres "SELECT coalesce(string_agg(datname, ' ' ORDER BY datname), '') FROM pg_database WHERE datname LIKE 'tcms%'"; }
pruefsumme() { ( cd "$(dirname "$1")" && sha256sum -- "$(basename "$1")" >"$(basename "$1").sha256" ); }

# Vorlage fuer alle Tests (einmal): .env und Dumps ausserhalb der
# Sicherungsablage. GUT: 2000 Eintraege; KAPUTT: im Datenteil abgeschnitten,
# Inhaltsverzeichnis lesbar, Pruefsumme passend.
VORLAGE="$TMP_DIR/vorlage"
vorlage_anlegen() {
  local gut="$VORLAGE/dumps/gut.dump" kaputt="$VORLAGE/dumps/kaputt.dump"
  mkdir -p "$VORLAGE/dumps"
  managed_env "$VORLAGE/env"
  bestand_anlegen tcms_quelle 2000
  pg_dump -U tcms -d tcms_quelle --format=custom --compress=6 >"$gut" </dev/null
  datenbanken_entfernen
  head -c $(( $(wc -c <"$gut") - 20000 )) "$gut" >"$kaputt"
  pruefsumme "$gut"; pruefsumme "$kaputt"
  pg_restore --list <"$kaputt" >/dev/null || test_fail "Testaufbau: Inhaltsverzeichnis des gekuerzten Dumps ist nicht lesbar"
  if pg_restore --data-only -f /dev/null <"$kaputt" 2>/dev/null; then test_fail "Testaufbau: gekuerzter Dump hat noch alle Daten"; fi
}

# Eigene Kopie der Vorlage und ein Server ohne tcms-Datenbanken.
testumgebung() {
  T="$TMP_DIR/$1"
  cp -a -- "$VORLAGE" "$T"
  export ENV_DATEI="$T/env" OUT="$T/out" CALLS="$T/calls" BACKUP_STAMP="$T/stamp" \
    RESTORE_STATE="$T/restore-merker" BACKUP_HOST_DIR="$T/backups"
  GUT="$T/dumps/gut.dump"; KAPUTT="$T/dumps/kaputt.dump"
  : >"$CALLS"
  datenbanken_entfernen
}

# Restore in eigener Prozessgruppe, unterbrochen mit <signal> an <stelle>.
# Setzt RC und verlangt, dass danach nur noch aufgeraeumt wird.
unterbrochener_restore() {
  local signal="$1" stelle="$2" code
  code=$((128 + $(kill -l "$signal")))
  : >"$CALLS"
  rm -f -- "$CALLS.unterbrochen" "$CALLS.zweites"
  RC=0
  set -m
  # Die Shell um die CLI wartet deren Ende ab (trap :), statt am Signal zu sterben.
  ( set +m; trap : HUP INT TERM; UNTERBRECHUNG="$signal:$stelle" restore "$GUT" ) &
  set +m
  wait "$!" 2>/dev/null || RC=$?
  assert_contains "$CALLS" "UNTERBRECHUNG $signal:$stelle"
  if sed '1,/^UNTERBRECHUNG/d' "$CALLS" | grep -v '^docker rm -f taxtronik-tcms-migrate$' | \
      grep -Eq '^compose|^docker|^MIGRATION|pg_restore|pg_dump'; then
    cat "$CALLS" "$OUT" >&2; test_fail "$signal, $stelle: der Restore lief nach dem Abbruch weiter"
  fi
  [[ "$RC" == "$code" ]] || { cat "$OUT" >&2; test_fail "$signal, $stelle: Exit $RC statt $code"; }
  assert_contains "$OUT" "TCMS-Restore abgebrochen (SIG$signal)"
  assert_not_contains "$OUT" "beschaedigt"
  assert_not_contains "$CALLS" "DIENST TROTZ MERKER"
}

assert_gesperrt() {
  : >"$CALLS"
  if deploy; then cat "$OUT" >&2; test_fail "$1: deploy startete das Tax-CMS auf einem unfertigen Stand ($(eintraege) Eintraege)"; fi
  assert_contains "$OUT" "./taxtronik tcms restore"
  assert_not_contains "$CALLS" "MIGRATION"
  assert_not_contains "$CALLS" "tcms-api"
  if sicherung; then cat "$OUT" >&2; test_fail "$1: Zeitplan-Sicherung meldete Erfolg"; fi
  assert_contains "$OUT" "./taxtronik tcms restore"
  assert_not_contains "$CALLS" "upload"
}

assert_bisheriger_stand() {
  [[ "$(eintraege)" == "6" && "$(migrationen)" == "1" ]] || \
    { cat "$OUT" >&2; test_fail "$1: bisheriger Stand verloren ($(eintraege) statt 6 Eintraege, $(migrationen) Migrationen, Datenbanken: $(datenbanken))"; }
  [[ "$(datenbanken)" == "tcms" ]] || { cat "$OUT" >&2; test_fail "$1: Reste nach dem Abbruch: $(datenbanken)"; }
  [[ ! -e "$RESTORE_STATE" ]] || test_fail "$1: Merker trotz unversehrtem Stand"
}

assert_wiederhergestellt() {
  [[ "$(eintraege)" == "2000" && "$(migrationen)" == "2" && "$(datenbanken)" == "tcms" && ! -e "$RESTORE_STATE" ]] || \
    { cat "$OUT" >&2; test_fail "$1: $(eintraege) Eintraege, $(migrationen) Migrationen, Datenbanken $(datenbanken), Merker $([[ -e "$RESTORE_STATE" ]] && printf ja || printf nein)"; }
  # Der beendete Container tcms-migrate bleibt stehen: Zeigte er auf den
  # frueheren Namen der neuen Datenbank, liesse `compose --profile tcms start`
  # ihn scheitern und tcms-api deshalb gestoppt.
  [[ "$(grep '^MIGRATION in ' "$CALLS" | tail -n1)" == "MIGRATION in tcms" ]] || \
    test_fail "$1: tcms-migrate gehoert nicht zur eingesetzten Datenbank ($(grep '^MIGRATION in ' "$CALLS" | tail -n1))"
}

# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------
# pg_restore scheitert im Datenteil: Der bisherige Stand bleibt die Datenbank
# tcms; Sicherung und deploy arbeiten mit ihm weiter.
test_pg_failed_restore_keeps_the_previous_database() {
  testumgebung kaputter-dump
  bestand_anlegen tcms 6
  if restore "$KAPUTT"; then test_fail "Restore eines abgeschnittenen Dumps meldete Erfolg"; fi
  assert_bisheriger_stand "abgeschnittener Dump"
  assert_contains "$OUT" "pg_restore fehlgeschlagen"
  assert_contains "$OUT" "Die bisherige TCMS-Datenbank ist unveraendert"
  sicherung || { cat "$OUT" >&2; test_fail "Sicherung des unversehrten Stands scheitert"; }
  restore "$GUT" || { cat "$OUT" >&2; test_fail "Wiederholung mit gueltigem Dump scheitert"; }
  assert_wiederhergestellt "Wiederholung"
  assert_before "$CALLS" "MIGRATION in tcms_restore_neu" "--force-recreate"
  deploy || { cat "$OUT" >&2; test_fail "deploy nach dem Restore scheitert"; }
  pass "a dump that breaks off during pg_restore leaves the previous TCMS database untouched (real PostgreSQL 18)"
}

# Der Migrationsschritt laeuft in der neuen Datenbank: Scheitert er (unbekannte
# Migration im Dump, CHECK bei Altbestand), bleibt der bisherige Stand.
test_pg_failed_migration_keeps_the_previous_database() {
  testumgebung migration
  bestand_anlegen tcms 6
  if MIGRATION=fehler restore "$GUT"; then test_fail "gescheiterter Migrationsschritt meldete Erfolg"; fi
  assert_bisheriger_stand "gescheiterter Migrationsschritt"
  assert_contains "$OUT" "Exit 4"
  assert_contains "$OUT" "Die bisherige TCMS-Datenbank ist unveraendert"
  assert_not_contains "$CALLS" "--force-recreate"
  deploy || { cat "$OUT" >&2; test_fail "deploy mit dem unversehrten Stand scheitert"; }
  assert_contains "$CALLS" "MIGRATION in tcms"
  pass "a failing migration step runs in the new database and leaves the previous TCMS database untouched"
}

# Neuer Host, leere Datenbank, kein Dump in der Ablage: Nach einem
# gescheiterten Restore sperrt der Merker deploy, Sicherung und doctor.
test_pg_failed_restore_into_an_empty_database_blocks_everything() {
  testumgebung neuer-host
  leere_datenbank
  if restore "$KAPUTT"; then test_fail "Restore eines abgeschnittenen Dumps meldete Erfolg"; fi
  assert_gesperrt "nach gescheitertem Restore"
  assert_contains "$OUT" "TCMS-Wiederherstellung nicht abgeschlossen"
  [[ ! -e "$BACKUP_STAMP" ]] || test_fail "Erfolgsstempel ohne gueltige Sicherung"
  [[ -f "$RESTORE_STATE" && "$(file_mode "$RESTORE_STATE")" == "600" ]] || test_fail "Merker fehlt oder ist nicht 0600"
  doctor_lauf
  grep -Eq 'FEHLT +TCMS_RESTORE' "$OUT" || { cat "$OUT" >&2; test_fail "doctor meldet den offenen Restore nicht als FEHLT"; }
  # Wiederanlauf nach einem abgebrochenen Full-Backup: Konsole ja, tcms-api nein.
  : >"$CALLS"
  cli 'load_env; tcms_restart_api' || { cat "$OUT" >&2; test_fail "Wiederanlauf der Konsole scheitert am offenen Restore"; }
  assert_not_contains "$CALLS" "tcms-api"
  restore "$GUT" || { cat "$OUT" >&2; test_fail "Wiederholung mit gueltigem Dump scheitert"; }
  assert_wiederhergestellt "Wiederholung"
  deploy || { cat "$OUT" >&2; test_fail "deploy nach gelungenem Restore gesperrt"; }
  pass "after a failed restore into an empty database deploy, backup and doctor refuse until a restore succeeds"
}

# Erster Start nur ohne Sicherungsstempel und ohne Dump; ein leerer Stand wird
# nie als Sicherung abgelegt (sonst verdraengt ihn die Rotation gute).
test_pg_first_start_needs_the_absence_of_stamp_and_dumps() {
  local fall leer name=tcms-db-20260101-013000-abc.dump
  for fall in stempel dump zeitplan vorab leerer-dump-anderer-stempel; do
    testumgebung "erststart-$fall"
    leere_datenbank
    mkdir -p "$BACKUP_HOST_DIR/tcms-zeitplan" "$BACKUP_HOST_DIR/tcms-pre-restore"
    case "$fall" in
      stempel) printf 'zeit=1700000000\ndatei=x.dump\n' >"$BACKUP_STAMP" ;;
      dump) cp "$GUT" "$BACKUP_HOST_DIR/$name" ;;
      zeitplan) cp "$GUT" "$BACKUP_HOST_DIR/tcms-zeitplan/$name" ;;
      vorab) cp "$GUT" "$BACKUP_HOST_DIR/tcms-pre-restore/$name" ;;
      leerer-dump-anderer-stempel)
        pg_dump -U tcms -d tcms --format=custom >"$BACKUP_HOST_DIR/$name" </dev/null
        printf 'zeit=1700000000\ndatei=x.dump\n' >"$BACKUP_STAMP" ;;
    esac
    assert_gesperrt "leere Datenbank mit Beleg ($fall)"
    assert_contains "$OUT" "kein erster Start"
    doctor_lauf
    grep -Eq 'FEHLT +TCMS_DATENBANK' "$OUT" || { cat "$OUT" >&2; test_fail "doctor meldet die leere Datenbank nicht als FEHLT"; }
  done
  # Frueher sicherte der Zeitplan auch die leere Datenbank: kein Beleg.
  testumgebung erststart
  leere_datenbank
  leer="$BACKUP_HOST_DIR/tcms-zeitplan/$name"
  mkdir -p "${leer%/*}"
  pg_dump -U tcms -d tcms --format=custom >"$leer" </dev/null
  printf 'zeit=1767231000\ndatei=%s\n' "$name" >"$BACKUP_STAMP"
  sicherung || { cat "$OUT" >&2; test_fail "Zeitplan vor dem ersten Start scheitert"; }
  assert_not_contains "$CALLS" "upload"
  [[ "$(find "$BACKUP_HOST_DIR" -name 'tcms-db-*.dump' | wc -l)" == "1" ]] || test_fail "leerer Stand als Sicherung abgelegt"
  # Der leere Dump ist keine Wiederherstellung und hinterlaesst keine Sperre.
  pruefsumme "$leer"
  if restore "$leer"; then test_fail "leerer Dump eingespielt"; fi
  assert_contains "$OUT" "enthaelt keine TCMS-Datenbank"
  [[ ! -e "$RESTORE_STATE" && "$(datenbanken)" == "tcms" ]] || test_fail "leerer Dump: Merker oder Reste ($(datenbanken))"
  deploy || { cat "$OUT" >&2; test_fail "echter erster Start verweigert"; }
  assert_contains "$CALLS" "MIGRATION in tcms"
  pass "an empty database counts as first start only without backup stamp and dumps, and is never stored as a backup"
}

# Bewusster Neubeginn nach einem gescheiterten Restore, Schritte wie im
# Runbook (tcms-betrieb.md, Abschnitt 7, "Erster Start").
test_pg_deliberate_new_start_after_a_failed_restore() {
  local dump
  testumgebung neubeginn
  leere_datenbank
  mkdir -p "$BACKUP_HOST_DIR" "$T/weggelegt"
  dump="$BACKUP_HOST_DIR/tcms-db-20260101-000000-abc.dump"
  cp "$KAPUTT" "$dump"; pruefsumme "$dump"
  if restore "$dump"; then test_fail "Restore eines abgeschnittenen Dumps meldete Erfolg"; fi
  mv -- "$dump" "$dump.sha256" "$T/weggelegt/"
  assert_gesperrt "Neubeginn ohne Entfernen des Merkers"
  mv -- "$RESTORE_STATE" "$T/weggelegt/"
  deploy || { cat "$OUT" >&2; test_fail "Neubeginn nach dem Runbook gesperrt"; }
  assert_contains "$CALLS" "MIGRATION in tcms"
  pass "a deliberate new start works after removing stamp, dumps and the restore marker as documented"
}

# Eine beschaedigte Seite laesst pg_dump scheitern; der Restore laeuft trotzdem
# und hebt die beschaedigte Datenbank auf.
test_pg_damaged_database_does_not_prevent_the_restore() {
  local datei rest alt
  testumgebung beschaedigt
  bestand_anlegen tcms_vorlage 2000
  # Seite 5 auf der Platte ueberschreiben, dann als Dateien kopieren: Die
  # Kopie hat keine Seiten im Puffer, der Schaden wird beim Lesen sichtbar.
  # Autovacuum ist fuer die Tabelle aus: Es aenderte die Seite im Puffer, der
  # naechste Checkpoint schriebe sie heil zurueck, und count(*) laese danach
  # nur noch den Index.
  sql tcms_vorlage 'CHECKPOINT'
  datei="$(sql tcms_vorlage "SELECT pg_relation_filepath('public.\"AuditEvent\"')")"
  sql postgres "COPY (SELECT 1) TO PROGRAM 'cat >/dev/null; dd if=/dev/urandom of=$datei bs=8192 seek=5 count=1 conv=notrunc 2>/dev/null'"
  sql postgres 'CREATE DATABASE tcms OWNER tcms TEMPLATE tcms_vorlage STRATEGY file_copy'
  sql postgres 'DROP DATABASE tcms_vorlage'
  [[ "$(eintraege)" == "keine" ]] || test_fail "Testaufbau: Tabelle ist trotz Schaden lesbar"
  : >"$CALLS"
  if deploy; then test_fail "deploy migrierte eine Datenbank, die sich nicht sichern laesst"; fi
  assert_not_contains "$CALLS" "MIGRATION"
  assert_contains "$OUT" "./taxtronik tcms restore"
  # Scheitert auch der erste Restore, gibt es keinen gueltigen Stand: Sperre.
  if restore "$KAPUTT"; then test_fail "Restore eines abgeschnittenen Dumps meldete Erfolg"; fi
  assert_gesperrt "beschaedigte Datenbank nach gescheitertem Restore"
  assert_contains "$OUT" "TCMS-Wiederherstellung nicht abgeschlossen"
  [[ "$(datenbanken)" == "tcms" ]] || test_fail "gescheiterter Restore stellte die beschaedigte Datenbank beiseite: $(datenbanken)"
  restore "$GUT" || { cat "$OUT" >&2; test_fail "beschaedigte Datenbank verhindert den Restore"; }
  [[ "$(eintraege)" == "2000" && ! -e "$RESTORE_STATE" ]] || test_fail "$(eintraege) statt 2000 Eintraege"
  rest="$(datenbanken)"
  [[ "$rest" =~ ^tcms\ (tcms_ungesichert_[0-9]{8}t[0-9]{6})$ ]] || test_fail "beschaedigte Datenbank nicht aufgehoben: $rest"
  alt="${BASH_REMATCH[1]}"
  assert_contains "$OUT" "$alt"
  [[ "$(sql "$alt" "SELECT to_regclass('public.\"AuditEvent\"') IS NOT NULL")" == "t" ]] || test_fail "aufgehobene Datenbank ist leer"
  doctor_lauf
  grep -Eq "WARN +TCMS_DATENBANK_REST .*$alt" "$OUT" || { cat "$OUT" >&2; test_fail "doctor nennt die aufgehobene Datenbank nicht"; }
  # Ein spaeterer Restore laesst sie stehen.
  restore "$GUT" || { cat "$OUT" >&2; test_fail "zweiter Restore scheitert"; }
  [[ "$(datenbanken)" == "tcms $alt" ]] || test_fail "zweiter Restore: $(datenbanken)"
  pass "a damaged TCMS database no longer blocks the restore and is kept under another name"
}

# Scheitert nur die Ablage der Vorabsicherung (kein Platz, keine Rechte), ist
# die Datenbank gesund: Der Restore endet, statt sie beiseitezustellen.
test_pg_unusable_backup_store_does_not_replace_a_healthy_database() {
  local fall
  for fall in voll kein-verzeichnis; do
    testumgebung "ablage-$fall"
    bestand_anlegen tcms 6
    mkdir -p "$BACKUP_HOST_DIR"
    case "$fall" in
      voll) export VOLL=1 ;;
      kein-verzeichnis) unset VOLL; : >"$BACKUP_HOST_DIR/tcms-pre-restore" ;;
    esac
    if restore "$GUT"; then cat "$OUT" >&2; test_fail "$fall: Restore ohne Sicherung der gesunden Datenbank ($(datenbanken))"; fi
    assert_bisheriger_stand "$fall"
    assert_contains "$OUT" "$BACKUP_HOST_DIR/tcms-pre-restore"
    assert_contains "$OUT" "Die bisherige TCMS-Datenbank ist unveraendert"
    assert_not_contains "$OUT" "beschaedigt"
    unset VOLL
    rm -f -- "$BACKUP_HOST_DIR/tcms-pre-restore" 2>/dev/null || true
    restore "$GUT" || { cat "$OUT" >&2; test_fail "$fall: Wiederholung scheitert"; }
    assert_wiederhergestellt "$fall"
  done
  pass "a full or unwritable backup store stops the restore instead of setting the healthy database aside"
}

# Startet der Datenbankserver nicht, ist tcms-api schon gestoppt: Die Meldung
# nennt trotzdem den Weg zurueck.
test_pg_server_that_does_not_start_leaves_a_way_back() {
  local fall
  testumgebung server-start
  bestand_anlegen tcms 6
  for fall in fehler krank; do
    if DBSTART="$fall" restore "$GUT"; then test_fail "$fall: Restore ohne Datenbankserver meldete Erfolg"; fi
    assert_bisheriger_stand "tcms-db $fall"
    assert_contains "$OUT" "./taxtronik compose --profile tcms up -d --no-deps tcms-api"
  done
  pass "a restore that cannot start the database server names the way back to the previous state"
}

# Ist die Platte des Datenbankservers voll, scheitert auch die Anmeldung an
# einer gesunden Datenbank: kein Schaden, also weder Merker noch Beiseitestellen.
test_pg_full_server_disk_is_not_a_damaged_database() {
  local fall
  testumgebung server-voll
  bestand_anlegen tcms 6
  export PLATTE=voll
  if restore "$GUT"; then cat "$OUT" >&2; test_fail "Restore auf voller Server-Platte meldete Erfolg"; fi
  unset PLATTE
  assert_bisheriger_stand "Server-Platte voll"
  assert_not_contains "$OUT" "beschaedigt"
  assert_contains "$OUT" "Speicherplatz"
  assert_contains "$OUT" "Die bisherige TCMS-Datenbank ist unveraendert"
  # Ausserhalb des Restores ebenso: erst die Platte, nicht gleich ein alter Dump.
  for fall in deploy sicherung doctor_lauf; do
    : >"$OUT"
    if PLATTE=voll "$fall" && [[ "$fall" != doctor_lauf ]]; then test_fail "$fall auf voller Server-Platte meldete Erfolg"; fi
    grep -q "nicht lesbar.*Speicherplatz" "$OUT" || { cat "$OUT" >&2; test_fail "$fall nennt den Speicherplatz nicht"; }
  done
  assert_bisheriger_stand "Server-Platte voll, deploy und Sicherung"
  restore "$GUT" || { cat "$OUT" >&2; test_fail "Wiederholung nach Freigabe des Platzes scheitert"; }
  assert_wiederhergestellt "Server-Platte wieder frei"
  pass "a full disk of the database server is never taken for a damaged database"
}

# Fehlende Datenbank (frueher: Abbruch zwischen DROP und CREATE), auch als Rest
# eines unterbrochenen DROP DATABASE (datconnlimit -2).
test_pg_missing_database_does_not_prevent_the_restore() {
  testumgebung fehlt
  assert_gesperrt "Datenbank fehlt"
  doctor_lauf
  grep -Eq 'FEHLT +TCMS_DATENBANK' "$OUT" || { cat "$OUT" >&2; test_fail "doctor meldet die fehlende Datenbank nicht als FEHLT"; }
  restore "$GUT" || { cat "$OUT" >&2; test_fail "fehlende Datenbank verhindert den Restore"; }
  assert_wiederhergestellt "fehlende Datenbank"
  testumgebung ungueltig
  bestand_anlegen tcms 6
  sql postgres "UPDATE pg_database SET datconnlimit = -2 WHERE datname = 'tcms'"
  assert_gesperrt "halb geloeschte Datenbank"
  restore "$GUT" || { cat "$OUT" >&2; test_fail "Rest eines unterbrochenen DROP DATABASE verhindert den Restore"; }
  [[ "$(eintraege)" == "2000" && ! -e "$RESTORE_STATE" ]] || test_fail "Restore ueber eine ungueltige Datenbank unvollstaendig"
  pass "a missing or half-dropped TCMS database no longer blocks the restore"
}

# Eine offene Sitzung auf template1 liess CREATE DATABASE nach dem DROP
# scheitern; eine offene Sitzung auf tcms verhindert den Tausch nicht.
test_pg_open_sessions_do_not_break_the_restore() {
  local -a sitzungen=()
  local db rc=0
  testumgebung sitzungen
  bestand_anlegen tcms 6
  for db in template1 tcms; do
    psql -X -q -U tcms -d "$db" -c 'SELECT pg_sleep(120)' </dev/null >/dev/null 2>&1 &
    sitzungen+=("$!")
    until [[ "$(sql postgres "SELECT count(*) FROM pg_stat_activity WHERE datname = '$db' AND query LIKE '%pg_sleep%'")" == "1" ]]; do sleep 0.2; done
  done
  restore "$GUT" || rc=$?
  sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE '%pg_sleep%' AND pid <> pg_backend_pid()" >/dev/null
  wait "${sitzungen[@]}" 2>/dev/null || true
  (( rc == 0 )) || { cat "$OUT" >&2; test_fail "Restore bei offenen Sitzungen: rc $rc, $(eintraege) Eintraege"; }
  assert_wiederhergestellt "offene Sitzungen"
  pass "open sessions on template1 or tcms cannot leave the installation without a TCMS database"
}

# Harter Abbruch an jeder Stelle, je einmal ueber einem gueltigen Stand und
# ueber einer leeren Datenbank.
test_pg_abort_at_every_step_is_safe_or_marked() {
  local stelle ausgang stand
  for ausgang in bestand leer; do
    for stelle in 'vor:pg_dump' 'nach:pg_dump' 'vor:CREATE ROLE' 'vor:CREATE DATABASE' 'nach:CREATE DATABASE' \
      'vor:pg_restore -U tcms' 'nach:pg_restore -U tcms' 'vor:compose --profile tcms up -d --no-deps tcms-migrate' \
      'vor:RENAME' 'nach:RENAME' 'vor:--force-recreate' 'vor:gexec'; do
      [[ "$ausgang/$stelle" != leer/*pg_dump ]] || continue
      testumgebung "abbruch-$ausgang-${stelle//[^A-Za-z_]/-}"
      if [[ "$ausgang" == bestand ]]; then bestand_anlegen tcms 6; else leere_datenbank; fi
      if ABBRUCH="$stelle" restore "$GUT" 2>/dev/null; then cat "$OUT" >&2; test_fail "$ausgang, $stelle: Abbruch nicht ausgeloest"; fi
      assert_contains "$CALLS" "ABBRUCH $stelle"
      stand="$(eintraege)"
      if [[ -e "$RESTORE_STATE" ]]; then
        [[ "$ausgang" == leer ]] || test_fail "$ausgang, $stelle: Merker trotz gueltigem Stand ($stand Eintraege)"
        assert_gesperrt "$ausgang, $stelle"
      elif [[ "$ausgang" == bestand && "$stand" == "6" && "$stelle" != *RENAME* ]] || \
          [[ "$ausgang/$stelle/$stand" == bestand/vor:RENAME/6 ]] || \
          [[ "$stelle" =~ ^(nach:RENAME|vor:--force-recreate|vor:gexec)$ && "$stand" == "2000" ]]; then
        # Unversehrter bisheriger Stand, oder der gepruefte neue: Es fehlen
        # hoechstens Dienststart und Aufraeumen.
        deploy || { cat "$OUT" >&2; test_fail "$ausgang, $stelle: gueltiger Stand ($stand) startet nicht"; }
        sicherung || { cat "$OUT" >&2; test_fail "$ausgang, $stelle: gueltiger Stand ($stand) laesst sich nicht sichern"; }
      else
        test_fail "$ausgang, $stelle: Stand $stand ohne Merker"
      fi
      restore "$GUT" || { cat "$OUT" >&2; test_fail "$ausgang, $stelle: Wiederholung scheitert"; }
      assert_wiederhergestellt "$ausgang, $stelle, Wiederholung"
    done
  done
  pass "a hard abort at any step keeps the previous database, the checked new one or the marker, and a repeated restore succeeds"
}

# Strg-C, kill und Verbindungsabbruch beenden den Restore an jeder Stelle. Vor
# dem Tausch gilt der bisherige Stand ohne Reste weiter, danach der schon
# gepruefte neue.
test_pg_signal_ends_the_restore_at_every_step() {
  local fall signal stelle ausgang
  local -a stellen=('vor:docker stop --time 30 taxtronik-tcms-api' 'vor:compose --profile tcms up -d --no-deps tcms-db'
    'vor:pg_restore --list' 'vor:pg_dump' 'nach:pg_dump' 'vor:CREATE ROLE' 'vor:CREATE DATABASE' 'nach:CREATE DATABASE'
    'vor:pg_restore -U tcms' 'nach:pg_restore -U tcms' 'vor:compose --profile tcms up -d --no-deps tcms-migrate'
    'nach:compose --profile tcms up -d --no-deps tcms-migrate' 'vor:docker wait' 'vor:RENAME' 'nach:RENAME'
    'vor:--force-recreate --wait --wait-timeout 180 tcms-api' 'nach:--force-recreate --wait --wait-timeout 180 tcms-api' 'vor:gexec')
  local -a faelle=()
  for stelle in "${stellen[@]}"; do faelle+=("INT|bestand|$stelle"); done
  for stelle in "${stellen[@]:6:9}"; do faelle+=("INT|leer|$stelle"); done
  # HUP nicht an "docker wait": Es laeuft in $(...), und bash reicht SIGHUP von
  # dort an die geerbte Jobliste weiter, hier also an den Test selbst.
  for signal in HUP TERM; do
    for stelle in 'vor:pg_dump' 'nach:pg_dump' 'nach:pg_restore -U tcms' 'vor:compose --profile tcms up -d --no-deps tcms-migrate' 'nach:RENAME'; do
      faelle+=("$signal|bestand|$stelle")
    done
  done
  for fall in "${faelle[@]}"; do
    IFS='|' read -r signal ausgang stelle <<<"$fall"
    testumgebung "signal-$signal-$ausgang-${stelle//[^A-Za-z_]/-}"
    if [[ "$ausgang" == bestand ]]; then bestand_anlegen tcms 6; else leere_datenbank; fi
    unterbrochener_restore "$signal" "$stelle"
    case "$ausgang/$stelle" in
      */nach:RENAME|*/*--force-recreate*|*/*gexec)
        [[ "$(eintraege)" == "2000" && ! -e "$RESTORE_STATE" ]] || test_fail "$fall: Stand $(eintraege), Merker $([[ -e "$RESTORE_STATE" ]] && printf ja || printf nein)"
        assert_contains "$OUT" "ein weiterer Restore ist nicht noetig"
        deploy || { cat "$OUT" >&2; test_fail "$fall: gepruefter Stand startet nicht"; } ;;
      bestand/*)
        assert_bisheriger_stand "$fall"
        assert_contains "$OUT" "Die bisherige TCMS-Datenbank ist unveraendert"
        [[ ! -e "$CALLS.migrate" ]] || test_fail "$fall: tcms-migrate blieb stehen" ;;
      leer/*)
        [[ -e "$RESTORE_STATE" && "$(datenbanken)" == "tcms" ]] || test_fail "$fall: kein gueltiger Stand, aber kein Merker oder Reste ($(datenbanken))"
        assert_gesperrt "$fall" ;;
    esac
    restore "$GUT" || { cat "$OUT" >&2; test_fail "$fall: Wiederholung scheitert"; }
    assert_wiederhergestellt "$fall, Wiederholung"
  done
  pass "SIGINT, SIGTERM and SIGHUP end the restore at every step and leave the previous database, the marker or the checked new state"
}

# Strg-C wird oft wiederholt, und die docker-CLI faengt es selbst ab: Das
# Aufraeumen entfernt die neue Datenbank trotzdem und klaert, ob getauscht wurde.
test_pg_second_signal_does_not_stop_the_cleanup() {
  local signal stelle
  for signal in INT HUP; do
    for stelle in 'nach:pg_restore -U tcms' 'nach:RENAME'; do
      testumgebung "zweites-$signal-${stelle//[^A-Za-z_]/-}"
      bestand_anlegen tcms 6
      ZWEITES=1 unterbrochener_restore "$signal" "$stelle"
      [[ -e "$CALLS.zweites" ]] || test_fail "$signal, $stelle: kein zweites Signal"
      [[ "$(datenbanken)" != *tcms_restore_neu* ]] || { cat "$OUT" >&2; test_fail "$signal, $stelle: neue Datenbank blieb stehen"; }
      assert_not_contains "$OUT" "ist unklar"
      assert_not_contains "$OUT" "nicht entfernt"
      if [[ "$stelle" == *RENAME ]]; then
        [[ "$(eintraege)" == "2000" ]] || test_fail "$signal, $stelle: $(eintraege) Eintraege"
        assert_contains "$OUT" "ein weiterer Restore ist nicht noetig"
      else
        assert_bisheriger_stand "$signal, $stelle"
      fi
    done
  done
  pass "a repeated signal does not stop the cleanup of an aborted restore"
}

# Riss die Verbindung nach dem Start von tcms-api ab, gilt der neue Stand:
# Was danach gebucht wird, darf kein zweiter Restore verwerfen.
test_pg_hangup_after_the_api_start_keeps_new_entries() {
  testumgebung verbindungsabbruch
  bestand_anlegen tcms 6
  unterbrochener_restore HUP 'nach:--force-recreate --wait --wait-timeout 180 tcms-api'
  sql tcms "INSERT INTO public.\"AuditEvent\" VALUES (100000, 'Mustereintrag nach dem Restore')"
  sicherung || { cat "$OUT" >&2; test_fail "Sicherung nach dem Verbindungsabbruch gesperrt"; }
  deploy || { cat "$OUT" >&2; test_fail "deploy nach dem Verbindungsabbruch gesperrt"; }
  [[ "$(eintraege)" == "2001" ]] || test_fail "$(eintraege) statt 2001 Eintraege"
  pass "entries written after a lost connection stay: tcms-api never runs behind an open restore marker"
}

# Wird tcms-api mit dem neuen Stand nicht gesund, bleibt die bisherige
# Datenbank bis zum naechsten gelungenen Restore erhalten.
test_pg_unhealthy_api_keeps_the_previous_database() {
  local alt
  testumgebung api-krank
  bestand_anlegen tcms 6
  if API=krank restore "$GUT"; then test_fail "nicht gesunder tcms-api meldete Erfolg"; fi
  [[ "$(eintraege)" == "2000" && ! -e "$RESTORE_STATE" ]] || test_fail "gepruefter Stand nicht aktiv: $(eintraege) Eintraege"
  [[ "$(datenbanken)" =~ ^tcms\ (tcms_vor_restore_[0-9]{8}t[0-9]{6})$ ]] || test_fail "bisherige Datenbank nicht erhalten: $(datenbanken)"
  alt="${BASH_REMATCH[1]}"
  [[ "$(eintraege "$alt")" == "6" ]] || test_fail "bisherige Datenbank unvollstaendig"
  assert_contains "$OUT" "$alt"
  assert_contains "$OUT" "$BACKUP_HOST_DIR/tcms-pre-restore/tcms-db-"
  doctor_lauf
  grep -Eq "WARN +TCMS_DATENBANK_REST .*$alt" "$OUT" || { cat "$OUT" >&2; test_fail "doctor nennt die bisherige Datenbank nicht"; }
  restore "$GUT" || { cat "$OUT" >&2; test_fail "Wiederholung scheitert"; }
  assert_wiederhergestellt "Wiederholung"
  pass "the previous TCMS database survives until tcms-api is healthy with the restored one"
}

# Pruefung vor dem Tausch: Dump einer fremden Datenbank und Dump mit einer
# unvollstaendigen Migration ersetzen den bisherigen Stand nicht.
test_pg_unusable_dump_is_rejected_before_the_swap() {
  local fremd halb
  testumgebung vorpruefung
  bestand_anlegen tcms 6
  sql postgres 'CREATE DATABASE tcms_fremd TEMPLATE template0'
  sql tcms_fremd 'CREATE TABLE andere (id int)'
  bestand_anlegen tcms_halb 40
  sql tcms_halb "INSERT INTO public._prisma_migrations VALUES ('20261117000000_halb', NULL, NULL)"
  fremd="$T/dumps/fremd.dump"; halb="$T/dumps/halb.dump"
  pg_dump -U tcms -d tcms_fremd --format=custom >"$fremd" </dev/null
  pg_dump -U tcms -d tcms_halb --format=custom >"$halb" </dev/null
  pruefsumme "$fremd"; pruefsumme "$halb"
  sql postgres 'DROP DATABASE tcms_fremd'; sql postgres 'DROP DATABASE tcms_halb'
  if restore "$fremd"; then test_fail "Dump ohne TCMS-Tabellen eingespielt"; fi
  assert_contains "$OUT" "enthaelt keine TCMS-Datenbank"
  assert_bisheriger_stand "fremder Dump"
  if restore "$halb"; then test_fail "Dump mit unvollstaendiger Migration eingespielt"; fi
  assert_contains "$OUT" "unvollstaendige"
  assert_bisheriger_stand "unvollstaendige Migration"
  pass "a dump without TCMS tables or with an unfinished migration is rejected before the previous database is touched"
}

# Waehrend ein Restore laeuft, startet weder ein zweiter (beide nutzten
# dieselbe neue Datenbank) noch deploy: Was tcms-api dann schriebe, ginge beim
# Tausch verloren.
test_pg_running_restore_excludes_restore_and_deploy() {
  local halter
  testumgebung parallel
  bestand_anlegen tcms 6
  ( exec 8>>"$RESTORE_STATE.lock"; flock 8; exec sleep 600 ) >/dev/null 2>&1 &
  halter=$!
  until ! flock -n "$RESTORE_STATE.lock" true; do sleep 0.1; done
  if restore "$GUT"; then test_fail "zweiter Restore lief neben dem ersten"; fi
  assert_contains "$OUT" "laeuft bereits"
  assert_not_contains "$CALLS" "docker stop"
  if deploy; then test_fail "deploy startete tcms-api waehrend eines Restores"; fi
  assert_not_contains "$CALLS" "tcms-api"
  sicherung || { cat "$OUT" >&2; test_fail "Sicherung des noch aktiven Stands gesperrt"; }
  kill "$halter"
  wait "$halter" 2>/dev/null || true
  restore "$GUT" || { cat "$OUT" >&2; test_fail "Restore nach dem Ende des anderen scheitert"; }
  assert_wiederhergestellt "nach dem parallelen Lauf"
  pass "a running restore excludes a second restore and deploy, not the backup of the active state"
}

vorlage_anlegen
run_test test_pg_failed_restore_keeps_the_previous_database
run_test test_pg_failed_migration_keeps_the_previous_database
run_test test_pg_failed_restore_into_an_empty_database_blocks_everything
run_test test_pg_first_start_needs_the_absence_of_stamp_and_dumps
run_test test_pg_deliberate_new_start_after_a_failed_restore
run_test test_pg_damaged_database_does_not_prevent_the_restore
run_test test_pg_unusable_backup_store_does_not_replace_a_healthy_database
run_test test_pg_server_that_does_not_start_leaves_a_way_back
run_test test_pg_full_server_disk_is_not_a_damaged_database
run_test test_pg_missing_database_does_not_prevent_the_restore
run_test test_pg_open_sessions_do_not_break_the_restore
run_test test_pg_abort_at_every_step_is_safe_or_marked
run_test test_pg_signal_ends_the_restore_at_every_step
run_test test_pg_second_signal_does_not_stop_the_cleanup
run_test test_pg_hangup_after_the_api_start_keeps_new_entries
run_test test_pg_unhealthy_api_keeps_the_previous_database
run_test test_pg_unusable_dump_is_rejected_before_the_swap
run_test test_pg_running_restore_excludes_restore_and_deploy

if (( TESTS_FAILED > 0 )); then
  printf '\n%s tcms-restore-postgres tests failed, %s passed:\n' "$TESTS_FAILED" "$TESTS_RUN" >&2
  printf '  not ok - %s\n' "${FAILED_TESTS[@]}" >&2
  exit 1
fi
printf '\n%s tcms-restore-postgres tests passed.\n' "$TESTS_RUN"
