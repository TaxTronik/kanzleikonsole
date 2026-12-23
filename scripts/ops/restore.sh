#!/usr/bin/env bash
# =============================================================================
# ./taxtronik restore — Teil der Operator-CLI (./taxtronik).
#
# Argumentpruefung vor jeder Seitenwirkung, Restore-Lauf und
# Produktions-Restore mit gestoppten Writern.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

PRODUCTION_RESTORE_CONFIRMATION="RESTORE_TAXTRONIK_PRODUCTION_DATABASE"
RESTORE_LIST_ONLY=0
RESTORE_PRODUCTION_TARGET=0
RESTORE_RELEASE_VERSION=""
RESTORE_FILE=""
RESTORE_ARGS=()

# Dump-Pfad des Aufrufers pruefen und absolut machen: pnpm startet restore.ts in
# apps/web, ein relativer Pfad zeigte dort ins Leere.
resolve_restore_file() {
  local file="$1" dir
  [[ -f "$file" && -r "$file" && -s "$file" ]] || \
    die "--file ist keine lesbare, nicht leere Datei: $file"
  dir="$(cd -- "$(dirname -- "$file")" && pwd -P)" || die "Verzeichnis nicht lesbar: $(dirname -- "$file")"
  RESTORE_FILE="$dir/$(basename -- "$file")"
}

# Validiert den Restore-Aufruf VOR jedem start/stop und damit vor jeder
# Seitenauswirkung des Operator-Wrappers. restore.ts prueft dieselben Regeln
# nochmals fuer direkte TypeScript-Aufrufe. RESTORE_ARGS enthaelt danach die
# Argumente fuer run_restore (mit absolutem Dump-Pfad).
validate_restore_args() {
  local seen=" " option_count=0 source_count=0 target_count=0
  local list_only=0 production_target=0 production_confirmation="" release_version="" arg value
  local file_source=0 file="" expect_sha256="" allow_unverified=0 confirm_overwrite=0
  RESTORE_ARGS=("$@")

  while (( $# > 0 )); do
    arg="$1"
    case " $seen " in
      *" $arg "*) die "Restore-Option doppelt angegeben: $arg" ;;
    esac

    case "$arg" in
      --list)
        seen+="$arg "; option_count=$((option_count + 1)); list_only=1; shift
        ;;
      --latest)
        seen+="$arg "; option_count=$((option_count + 1)); source_count=$((source_count + 1)); shift
        ;;
      --key|--file)
        [[ $# -ge 2 && -n "${2:-}" && "$2" != --* ]] || die "$arg erwartet genau einen nicht-leeren Wert."
        [[ "$arg" != "--file" ]] || { file_source=1; file="$2"; }
        seen+="$arg "; option_count=$((option_count + 1)); source_count=$((source_count + 1)); shift 2
        ;;
      --target-url)
        [[ $# -ge 2 && -n "${2:-}" && "$2" != --* ]] || die "$arg erwartet genau einen nicht-leeren Wert."
        value="$2"
        [[ "$value" == postgres://* || "$value" == postgresql://* ]] || \
          die "--target-url muss mit postgres:// oder postgresql:// beginnen."
        seen+="$arg "; option_count=$((option_count + 1)); target_count=$((target_count + 1)); shift 2
        ;;
      --production-target)
        seen+="$arg "; option_count=$((option_count + 1)); target_count=$((target_count + 1)); production_target=1; shift
        ;;
      --confirm-production-restore)
        [[ $# -ge 2 && -n "${2:-}" && "$2" != --* ]] || die "$arg erwartet genau einen nicht-leeren Wert."
        production_confirmation="$2"
        seen+="$arg "; option_count=$((option_count + 1)); shift 2
        ;;
      --release-version)
        [[ $# -ge 2 && -n "${2:-}" && "$2" != --* ]] || die "$arg erwartet genau einen nicht-leeren Wert."
        release_version="$2"
        seen+="$arg "; option_count=$((option_count + 1)); shift 2
        ;;
      --confirm-overwrite|--no-smoke-test)
        [[ "$arg" != "--confirm-overwrite" ]] || confirm_overwrite=1
        seen+="$arg "; option_count=$((option_count + 1)); shift
        ;;
      --expect-sha256)
        [[ $# -ge 2 && -n "${2:-}" && "$2" != --* ]] || die "$arg erwartet genau einen nicht-leeren Wert."
        [[ "$2" =~ ^[0-9A-Fa-f]{64}$ ]] || \
          die "--expect-sha256 erwartet einen SHA-256-Wert aus genau 64 Hex-Zeichen."
        expect_sha256="$2"
        seen+="$arg "; option_count=$((option_count + 1)); shift 2
        ;;
      --allow-unverified)
        seen+="$arg "; option_count=$((option_count + 1)); allow_unverified=1; shift
        ;;
      *)
        die "Unbekannte Restore-Option: $arg"
        ;;
    esac
  done

  if (( list_only == 1 )); then
    (( option_count == 1 )) || die "--list ist read-only und darf nicht mit weiteren Optionen kombiniert werden."
  else
    (( source_count == 1 )) || \
      die "Genau eine Restore-Quelle ist Pflicht: --latest, --key <s3-key> oder --file <pfad>."
    # Integritaet der S3-Quelle: ohne passenden BackupRecord bricht restore.ts ab,
    # ausser der Betreiber uebergibt den erwarteten Hash oder gibt ausdruecklich frei.
    [[ -z "$expect_sha256" || "$allow_unverified" == "0" ]] || \
      die "--expect-sha256 und --allow-unverified schliessen sich aus."
    [[ "$allow_unverified" == "0" || "$file_source" == "0" ]] || \
      die "--allow-unverified gilt nur fuer S3-Quellen (--latest, --key)."
    (( target_count == 1 )) || \
      die "Genau ein Restore-Ziel ist Pflicht: --target-url <postgres-url> oder --production-target."
    if (( production_target == 1 )); then
      [[ "$production_confirmation" == "$PRODUCTION_RESTORE_CONFIRMATION" ]] || \
        die "--production-target erfordert die exakte Bestaetigung: --confirm-production-restore $PRODUCTION_RESTORE_CONFIRMATION"
      [[ "$release_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || \
        die "--production-target erfordert --release-version X.Y.Z passend zum wiederhergestellten Backup."
      (( confirm_overwrite == 1 )) || \
        die "--production-target ersetzt die Produktivdatenbank und erfordert --confirm-overwrite."
    else
      [[ -z "$production_confirmation" ]] || \
        die "--confirm-production-restore ist nur zusammen mit --production-target erlaubt."
      [[ -z "$release_version" ]] || \
        die "--release-version ist nur zusammen mit --production-target erlaubt."
    fi
    if (( file_source == 1 )); then
      resolve_restore_file "$file"
      local i
      for ((i = 0; i < ${#RESTORE_ARGS[@]}; i++)); do
        [[ "${RESTORE_ARGS[i]}" != "--file" ]] || RESTORE_ARGS[i + 1]="$RESTORE_FILE"
      done
    fi
  fi

  RESTORE_LIST_ONLY="$list_only"
  RESTORE_PRODUCTION_TARGET="$production_target"
  RESTORE_RELEASE_VERSION="$release_version"
}

restore_needs_s3() {
  local arg
  for arg in "$@"; do
    [[ "$arg" == "--file" ]] && return 1
  done
  return 0
}

# restore.ts mit den Host-Werkzeugen. Ohne `--` vor den Argumenten: pnpm reicht es
# woertlich weiter, restore.ts weist es als unbekannte Option ab.
run_restore_cli() {
  require_cmd pnpm
  generate_prisma_client_for_host_tools
  if ! command -v pg_restore >/dev/null 2>&1; then
    export PG_RESTORE_PATH="$ROOT/infra/scripts/pg_restore-via-container.sh"
    info "pg_restore fehlt auf dem Host -> nutze pg_restore aus dem Postgres-Container (PG_RESTORE_PATH)."
  fi
  ( cd "$ROOT" && pnpm --filter @taxtronik/web backup:restore "$@" )
}

run_restore() {
  info "Restore starten"
  if restore_needs_s3 "$@"; then
    if [[ "${RESTORE_LIST_ONLY:-0}" == "1" ]]; then
      # --list ist strikt read-only: keine Container starten, keine Credentials
      # neu laden und keine Buckets initialisieren. Ist S3 nicht erreichbar,
      # endet der Aufruf mit einer klaren Betriebsanweisung.
      s3_preflight || die "Read-only Restore-Liste konnte S3 nicht erreichen. Stack zuerst separat starten; --list veraendert keinen Dienstzustand."
    else
      ensure_s3_ready_for_backup
    fi
  fi
  run_restore_cli "$@"
}

# Produktions-Restore: Dump laden, Hash und Archiv vollstaendig pruefen, solange
# der Betrieb laeuft. Ein falscher --key, ein Dump ohne BackupRecord oder ein
# beschaedigtes Archiv darf weder Dienste stoppen noch die Startsperre setzen.
# Sind Datenbank oder Object Store nicht erreichbar (Totalausfall), prueft
# restore.ts die Quelle erst nach dem Start der Infrastruktur.
check_restore_source_before_stop() {
  local health
  health="$(docker inspect --format '{{.State.Health.Status}}' taxtronik-postgres 2>/dev/null || true)"
  if [[ "$health" != "healthy" ]] || { restore_needs_s3 "$@" && ! s3_preflight; }; then
    warn "Quelle vor dem Stopp nicht pruefbar (Datenbank oder Object Store nicht erreichbar); die Pruefung folgt vor dem Einspielen."
    return 0
  fi
  info "Restore-Quelle pruefen (Betrieb laeuft weiter)"
  run_restore_cli "$@" --check-source || \
    die "Restore-Quelle nicht verwendbar; Betriebszustand unveraendert, kein Dienst gestoppt."
}

assert_restore_writers_stopped() {
  local container running
  for container in taxtronik-app taxtronik-worker taxtronik-n8n; do
    running="$(docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null || true)"
    [[ "$running" != "true" ]] || die "Produktions-Restore verweigert: $container laeuft weiterhin."
  done
}

cmd_restore() {
  local restore_rc=0
  # Muss vor load_env/preflight/start_infra laufen: fehlerhafte oder
  # widerspruechliche Argumente duerfen keinerlei Betriebszustand veraendern.
  validate_restore_args "$@"
  set -- "${RESTORE_ARGS[@]}"
  [[ "$RESTORE_LIST_ONLY" == "1" ]] || dienstlauf_sperren
  load_env; preflight_common; assert_production_env
  unset TAXTRONIK_PRODUCTION_RESTORE_QUIESCED

  if [[ "$RESTORE_LIST_ONLY" == "1" ]]; then
    run_restore "$@" || { restore_rc=$?; return "$restore_rc"; }
    info "Restore-Liste gelesen (read-only)."
    return 0
  fi

  if [[ "$RESTORE_PRODUCTION_TARGET" == "1" ]]; then
    # Prueft Release-Vertrag, .env und Compose-Dateien wie `compose stop`. Fiele ein
    # Fehler erst dort auf, sperrte die Startsperre schon das deploy, das ihn behebt.
    compose config --quiet || die "Compose-Konfiguration ungueltig; Betriebszustand unveraendert, kein Dienst gestoppt."
    check_restore_source_before_stop "$@"
    begin_database_restore_authorization "$RESTORE_RELEASE_VERSION"
    warn "PRODUKTIONS-RESTORE: App, Worker und n8n werden jetzt quiesziert und bleiben auch nach Erfolg/Fehler gestoppt."
    compose stop app worker n8n || die "Schreibdienste konnten vor dem Produktions-Restore nicht vollstaendig gestoppt werden."
    assert_restore_writers_stopped
    export TAXTRONIK_PRODUCTION_RESTORE_QUIESCED=1
  fi

  # Ein Restore aus einer lokalen Datei braucht den Object Store nicht.
  if restore_needs_s3 "$@"; then
    start_infra || die "Infrastruktur konnte nicht vollstaendig gestartet werden (Meldung oben)."
  else
    start_infra_fuer_datenbank || true
  fi
  wait_postgres_healthy
  if restore_needs_s3 "$@"; then
    wait_seaweedfs_healthy
  fi
  sync_postgres_roles_from_env

  run_restore "$@" || {
    restore_rc=$?
    if [[ "$RESTORE_PRODUCTION_TARGET" == "1" ]]; then
      warn "Produktions-Restore fehlgeschlagen (Exit $restore_rc). App, Worker und n8n bleiben zur sicheren Diagnose gestoppt."
    fi
    return "$restore_rc"
  }
  if [[ "$RESTORE_PRODUCTION_TARGET" == "1" ]]; then
    authorize_database_restore_release "$RESTORE_RELEASE_VERSION"
    dienstlauf_freigeben
    warn "Produktions-Restore fertig. App, Worker und n8n bleiben absichtlich gestoppt; passenden Release-Vertrag pruefen und erst danach starten."
  else
    dienstlauf_freigeben
    info "Restore in explizites Ziel fertig."
  fi
}

# ---------------------------------------------------------------------------
# TCMS Stufe 2: Restore der verwalteten TCMS-Datenbank
#   ./taxtronik tcms restore --file <dump> --confirm-overwrite RESTORE_TCMS_DATABASE
# Reihenfolge: Release-Vertrag, Images und Code-Schluessel pruefen -> tcms-api
# und tcms-migrate stoppen -> tcms-db gesund -> Archiv enthaelt ein Tax-CMS ->
# bisherigen Stand sichern -> Rollen/Passwoerter aus .env -> in die neue
# Datenbank TCMS_RESTORE_DB einspielen (eine Transaktion, Abbruch beim ersten
# Fehler) -> dort tcms-migrate (Bootstrap, ausstehende Migrationen, Pruefung)
# und Pruefung des Inhalts -> beide Datenbanken in einer Transaktion umbenennen
# -> tcms-api -> bisherige Datenbank loeschen, sobald tcms-api healthy ist.
#
# Bis zum Umbenennen bleibt die Datenbank tcms unberuehrt; danach ist sie der
# fertig migrierte und gepruefte Stand. Gab es vorher keinen gueltigen Stand
# (Datenbank fehlt, ist leer, fremd oder nachweislich beschaedigt), steht vom
# Einspielen bis zum Umbenennen der Merker TCMS_RESTORE_STATE (Bedeutung und
# Sperren: tcms.sh). Er entfaellt vor dem Start von tcms-api: Hinter einem
# offenen Merker wird nie geschrieben, ein wiederholter Restore verwirft also
# keine neuen Eintraege. Jeder Zwischenstand loest sich durch erneutes Aufrufen.
#
# SIGINT, SIGTERM und SIGHUP beenden den Restore an jeder Stelle
# (tcms_restore_unterbrochen).
# ---------------------------------------------------------------------------
TCMS_RESTORE_CONFIRMATION="RESTORE_TCMS_DATABASE"
TCMS_RESTORE_DB="tcms_restore_neu"
TCMS_PRE_RESTORE_DIR="tcms-pre-restore"
# Startet tcms-api mit dem aktiven Stand, ohne Migration.
TCMS_API_START="./taxtronik compose --profile tcms up -d --no-deps tcms-api"
TCMS_RESTORE_FILE=""

# Vor jeder Seitenwirkung (auch vor load_env): Optionen, Bestaetigung, Datei,
# Pruefsumme. <dump>.sha256 ist Pflicht (Backup und Bucket fuehren sie mit):
# Ein Dump ohne passende Pruefsumme wird nie eingespielt.
validate_tcms_restore_args() {
  local file="" confirm="" seen_confirm=0
  while (( $# > 0 )); do
    case "$1" in
      --file)
        [[ $# -ge 2 && -n "$2" && "$2" != --* && -z "$file" ]] || die "--file erwartet genau einen Pfad."
        file="$2"; shift 2 ;;
      --confirm-overwrite)
        [[ $# -ge 2 && "$seen_confirm" == "0" ]] || die "--confirm-overwrite erwartet genau einen Wert."
        confirm="$2"; seen_confirm=1; shift 2 ;;
      *) die "Unbekannte Option: $1 (Nutzung: ./taxtronik tcms restore --file <dump> --confirm-overwrite $TCMS_RESTORE_CONFIRMATION)" ;;
    esac
  done
  [[ -n "$file" ]] || die "Nutzung: ./taxtronik tcms restore --file <dump> --confirm-overwrite $TCMS_RESTORE_CONFIRMATION"
  [[ "$confirm" == "$TCMS_RESTORE_CONFIRMATION" ]] || \
    die "Der TCMS-Restore ersetzt die TCMS-Datenbank. Bestaetigung exakt: --confirm-overwrite $TCMS_RESTORE_CONFIRMATION"
  [[ -f "$file" && -r "$file" && ! -L "$file" ]] || die "Dump ist keine lesbare regulaere Datei: $file"
  [[ -f "$file.sha256" && ! -L "$file.sha256" ]] || \
    die "Pruefsummen-Datei $file.sha256 fehlt; Restore verweigert (sie liegt neben jedem Backup und im Bucket)."
  ( cd "$(dirname "$file")" && sha256sum --check --quiet -- "$(basename "$file").sha256" ) >/dev/null 2>&1 || \
    die "SHA-256 des Dumps stimmt nicht mit $file.sha256 ueberein; Restore verweigert."
  [[ "$(cut -d' ' -f3- "$file.sha256")" == "$(basename "$file")" && "$(wc -l <"$file.sha256")" -eq 1 ]] || \
    die "Pruefsummen-Datei $file.sha256 muss genau den Dump nennen; Restore verweigert."
  TCMS_RESTORE_FILE="$file"
}

# Aufruf: <begonnen> <dump> <sicherung des bisherigen Stands>
tcms_restore_merker_schreiben() {
  local inhalt
  printf -v inhalt 'format=1\nbegonnen=%s\nquelle=%s\nvorab=%s\n' "$1" "$2" "$3"
  datei_ersetzen "$TCMS_RESTORE_STATE" "$inhalt" || return 1
  # Der Merker muss einen Stromausfall vor der Datenbank ueberstehen.
  sync -- "$TCMS_RESTORE_STATE" "$(dirname "$TCMS_RESTORE_STATE")" 2>/dev/null || true
}

# Die Abbruchfunktionen lesen _TCMS_RESTORE_PHASE und _TCMS_RESTORE_ALT (Name der
# bisherigen Datenbank nach dem Tausch) aus cmd_tcms_restore; exportiert, weil
# notfall_traps sie in einem eigenen Prozess ausfuehrt. Phasen: vorbereiten ->
# einspielen (TCMS_RESTORE_DB kann bestehen) -> migrieren (tcms-migrate kann
# laufen) -> tauschen (Ausgang offen) -> eingesetzt.

# Wie die, mit eigenem Exit-Code. Hier ist alles aufgeraeumt oder nichts
# aufzuraeumen; der EXIT-Trap gilt nur fuer ein unerwartetes Ende.
tcms_restore_ende() {
  trap - EXIT
  ( die "$2" ) || exit "$1"
}

tcms_restore_neue_loeschen() {
  printf 'DROP DATABASE IF EXISTS %s WITH (FORCE);\n' "$TCMS_RESTORE_DB" | \
    docker exec -i "$TCMS_DB_CONTAINER" psql -X -q -U tcms -d postgres -v ON_ERROR_STOP=1
}

# Abbruch, solange die Datenbank tcms nicht getauscht ist. $2: Exit-Code.
tcms_restore_abbrechen() {
  case "$_TCMS_RESTORE_PHASE" in
    # tcms-migrate laeuft abgekoppelt weiter; doctor hielte den Lauf in der
    # verworfenen Datenbank sonst fuer den der Installation.
    migrieren|tauschen) docker rm -f "$TCMS_MIGRATE_CONTAINER" >/dev/null 2>&1 || true ;;
  esac
  if [[ "$_TCMS_RESTORE_PHASE" != "vorbereiten" ]]; then
    tcms_restore_neue_loeschen || \
      warn "Unvollstaendige Datenbank $TCMS_RESTORE_DB nicht entfernt; der naechste Restore entfernt sie."
  fi
  if tcms_restore_offen; then
    tcms_restore_ende "${2:-1}" "$1 Es gibt keinen gueltigen TCMS-Stand: tcms-api bleibt gestoppt, deploy, update und Sicherung bleiben gesperrt (Merker $TCMS_RESTORE_STATE), bis ein Restore gelingt. $TCMS_RESTORE_HINWEIS"
  fi
  tcms_restore_ende "${2:-1}" "$1 Die bisherige TCMS-Datenbank ist unveraendert; tcms-api ist gestoppt. Restore wiederholen oder mit dem bisherigen Stand weiterarbeiten: $TCMS_API_START"
}

# Tausch gescheitert oder unterbrochen. Zuerst faellt TCMS_RESTORE_DB weg: Das
# wartet eine noch laufende Umbenennung ab, und ohne sie gelingt keine mehr.
# Danach zeigt der neue Name der bisherigen Datenbank, ob getauscht wurde.
# rc 0: getauscht. $1: Meldung, $2: Exit-Code.
tcms_restore_tausch_klaeren() {
  local getauscht=""
  if tcms_restore_neue_loeschen; then
    getauscht="$(tcms_db_query "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${_TCMS_RESTORE_ALT:-tcms}')" postgres || true)"
  fi
  case "$getauscht" in
    t) return 0 ;;
    f) tcms_restore_abbrechen "$1" "${2:-1}" ;;
    *) tcms_restore_ende "${2:-1}" "$1 Ob die Datenbanken getauscht wurden, ist unklar (Datenbankserver antwortet nicht); tcms-api bleibt gestoppt. $TCMS_RESTORE_HINWEIS" ;;
  esac
}

# Strg-C, kill, Verbindungsabbruch. Ohne trap liefe der Restore weiter: Die
# docker-CLI beendet sich bei Strg-C mit gewoehnlichem Exit-Code, und bash
# haelt das Signal dann fuer erledigt; pg_dump saehe nur wie gescheitert aus.
# Weitere Signale unterbrechen das kurze Aufraeumen nicht (notfall_traps), ein
# SIGTERM an diesen Prozess schon (sicher: Ohne Tausch bleibt der Merker).
# EXIT: Der Lauf endete ohne tcms_restore_ende, etwa weil bash 5.2 den Trap eines
# Signals nicht lesen konnte (selten, Exit 2) oder ein Schritt selbst abbrach.
# $1: Exit-Code, $2: Signal ohne SIG oder EXIT.
tcms_restore_unterbrochen() {
  local code="$1" text="TCMS-Restore abgebrochen (SIG$2)."
  shield_exit_cleanup
  if [[ "$2" == "EXIT" ]]; then
    (( code != 0 )) || code=1
    text="TCMS-Restore unerwartet beendet (Exit $code)."
  fi
  case "$_TCMS_RESTORE_PHASE" in
    vorbereiten|einspielen|migrieren) tcms_restore_abbrechen "$text" "$code" ;;
    tauschen) tcms_restore_tausch_klaeren "$text" "$code" ;;
  esac
  rm -f -- "$TCMS_RESTORE_STATE"
  tcms_restore_ende "$code" "$text Die TCMS-Datenbank ist wiederhergestellt und geprueft; ein weiterer Restore ist nicht noetig. Dienst starten: $TCMS_API_START"
}

# Vor jeder Wirkung. Auf einem neuen Host haelt deploy vor der leeren
# Datenbank an und schreibt deshalb noch kein $STATE: Dann loest der Restore
# den signierten Release-Vertrag wie deploy fuer diesen Aufruf auf. Fehlende
# Images fielen sonst erst mitten im Restore auf (pull_policy never); sind
# beide da, geht es ohne Registry.
tcms_restore_release_bereitstellen() {
  local prefix="${TAXTRONIK_IMAGE_PREFIX:-taxtronik}"
  if images_from_registry && [[ ! -f "$STATE" ]]; then prepare_release_contract; fi
  ensure_compose_image_pinning
  if docker image inspect "${prefix%/}/tcms-migrate:${TCMS_VERSION:-}${TCMS_MIGRATE_DIGEST_SUFFIX:-}" >/dev/null 2>&1 && \
      docker image inspect "${prefix%/}/tcms-api:${TCMS_VERSION:-}${TCMS_API_DIGEST_SUFFIX:-}" >/dev/null 2>&1; then
    return 0
  fi
  provide_tcms_images
}

# Der Datenbankserver antwortet und kann schreiben (4 MB, vergaenglich). Ein
# Schaden kann ihn beim Lesen neu starten lassen: bis zu 30 Versuche.
tcms_restore_server_bereit() {
  local versuch
  for versuch in {1..30}; do
    if tcms_db_query "CREATE TEMP TABLE schreibprobe AS SELECT repeat('x', 1000) FROM generate_series(1, 4000)" postgres >/dev/null 2>&1; then return 0; fi
    (( versuch == 30 )) || tcms_sleep 1
  done
  return 1
}

# Nach gescheiterter Sicherung des bisherigen Stands. rc 0: Die Datenbank ist
# nachweislich nicht lesbar (pg_dump scheitert auch ohne Ablage, obwohl der
# Server davor und danach bereit ist), rc 1: Sie ist lesbar, es lag an der
# Ablage, rc 2: Der Server ist nicht bereit. Auf voller Platte lehnt er auch
# die Anmeldung an einer gesunden Datenbank ab (pg_internal.init).
tcms_restore_db_unlesbar() {
  info "Sicherung fehlgeschlagen; pruefen, ob die Datenbank, der Server oder die Ablage die Ursache ist"
  tcms_restore_server_bereit || return 2
  if docker exec "$TCMS_DB_CONTAINER" pg_dump -U tcms -d tcms --format=custom --compress=0 >/dev/null; then return 1; fi
  tcms_restore_server_bereit || return 2
}

# Dump in TCMS_RESTORE_DB einspielen. template0: Sitzungen auf template1
# verhindern das Anlegen nicht.
tcms_restore_einspielen() {
  printf 'DROP DATABASE IF EXISTS %s WITH (FORCE);\nCREATE DATABASE %s OWNER tcms TEMPLATE template0;\n' \
    "$TCMS_RESTORE_DB" "$TCMS_RESTORE_DB" | \
    docker exec -i "$TCMS_DB_CONTAINER" psql -X -q -U tcms -d postgres -v ON_ERROR_STOP=1 || \
    tcms_restore_abbrechen "Neue Datenbank $TCMS_RESTORE_DB konnte nicht angelegt werden."
  docker exec -i "$TCMS_DB_CONTAINER" pg_restore -U tcms -d "$TCMS_RESTORE_DB" --exit-on-error --single-transaction <"$1" || \
    tcms_restore_abbrechen "pg_restore fehlgeschlagen (Meldung oben)."
}

# Inhalt von TCMS_RESTORE_DB: Kerntabellen des Tax-CMS vorhanden, mindestens
# eine Migration gelaufen, keine unvollstaendig. $1: Zeitpunkt der Pruefung.
tcms_restore_pruefen() {
  local ergebnis
  ergebnis="$(tcms_db_query "SELECT CASE
      WHEN to_regclass('public.\"TcmsProgramm\"') IS NULL OR to_regclass('public.\"AuditEvent\"') IS NULL THEN 'Kerntabellen des Tax-CMS fehlen'
      WHEN count(*) FILTER (WHERE finished_at IS NOT NULL) = 0 THEN 'keine abgeschlossene Migration'
      WHEN count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) > 0 THEN 'unvollstaendige Migration im Migrationsstand'
      ELSE 'ok' END FROM public._prisma_migrations" "$TCMS_RESTORE_DB")" || ergebnis="nicht abfragbar"
  [[ "$ergebnis" == "ok" ]] || tcms_restore_abbrechen "Pruefung $1 nicht bestanden: ${ergebnis:-keine Antwort}."
}

# Beide Umbenennungen in einer Transaktion: tcms ist danach entweder die alte
# oder die neue Datenbank. $1: neuer Name der bisherigen, leer = es gab keine.
tcms_restore_tauschen() {
  {
    printf "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('tcms', '%s') AND pid <> pg_backend_pid();\n" "$TCMS_RESTORE_DB"
    printf 'BEGIN;\n'
    [[ -z "$1" ]] || printf 'ALTER DATABASE tcms RENAME TO %s;\n' "$1"
    printf 'ALTER DATABASE %s RENAME TO tcms;\nCOMMIT;\n' "$TCMS_RESTORE_DB"
  } | docker exec -i "$TCMS_DB_CONTAINER" psql -X -q -U tcms -d postgres -v ON_ERROR_STOP=1 >/dev/null
}

# Erst bei gesundem tcms-api; der bisherige Stand liegt als gepruefter Dump
# vor. tcms_ungesichert_* bleibt fuer den Betreiber.
tcms_restore_alte_loeschen() {
  printf "SELECT format('DROP DATABASE IF EXISTS %%I WITH (FORCE)', datname) FROM pg_database WHERE datname ~ '^tcms_vor_restore_[0-9t]+\$' \\\\gexec\n" | \
    docker exec -i "$TCMS_DB_CONTAINER" psql -X -q -U tcms -d postgres -v ON_ERROR_STOP=1
}

cmd_tcms_restore() {
  local file container bestand="" zeit begonnen vorab="" ablage rc=0 inhalt tabelle sperre
  validate_tcms_restore_args "$@"
  file="$TCMS_RESTORE_FILE"
  # Vor der eigenen Sperre: Solange dieser Aufruf noch wartet, hielte der
  # laufende sonst den Restore fuer aktiv und liesse tcms-api gestoppt.
  dienstlauf_sperren
  load_env
  [[ "$(tcms_deployment_mode)" == "managed" ]] || die "TCMS-Restore gilt fuer TCMS_DEPLOYMENT=managed."
  require_env TCMS_DB_SUPERUSER_PASSWORD TCMS_DB_OWNER_PASSWORD TCMS_DB_APP_PASSWORD
  require_cmd flock
  tcms_assert_code_key_ready
  ablage="$(resolve_backup_host_dir)" || die "Sicherungsablage nicht erreichbar; nichts veraendert."
  # Fuer Compose-Befehle, die die gemeinsame Sperre nicht pruefen: tcms-api
  # startete sonst auf dem Stand, den dieser Lauf gleich ersetzt
  # (tcms_restore_laeuft).
  exec {sperre}>>"$TCMS_RESTORE_LOCK" || die "Sperrdatei $TCMS_RESTORE_LOCK nicht schreibbar; nichts veraendert."
  flock -w 3 "$sperre" || die "Ein TCMS-Restore laeuft bereits; nichts veraendert."
  local _TAXTRONIK_INTERNAL_TCMS_RESTORE=1
  tcms_restore_release_bereitstellen
  warn "TCMS-RESTORE: tcms-api wird gestoppt und die TCMS-Datenbank aus $file ersetzt."
  export _TCMS_RESTORE_PHASE=vorbereiten _TCMS_RESTORE_ALT=""
  notfall_traps tcms_restore_unterbrochen EXIT HUP INT TERM
  # tcms-migrate laeuft nur noch, wenn ein frueherer Restore hart abbrach.
  for container in "$TCMS_API_CONTAINER" "$TCMS_MIGRATE_CONTAINER"; do
    if docker inspect "$container" >/dev/null 2>&1; then
      docker stop --time 30 "$container" >/dev/null || tcms_restore_ende 1 "$container konnte nicht gestoppt werden; die TCMS-Datenbank ist unveraendert. Docker pruefen, dann den Restore wiederholen."
    fi
  done
  compose --profile tcms up -d --no-deps tcms-db || tcms_restore_abbrechen "tcms-db konnte nicht gestartet werden."
  ( tcms_wait_db_healthy ) || tcms_restore_abbrechen "tcms-db ist nicht bereit."
  # Inhalt vor dem Merker pruefen: Ein leerer oder fremder Dump sperrt nichts.
  inhalt="$(docker exec -i "$TCMS_DB_CONTAINER" pg_restore --list <"$file")" || \
    tcms_restore_abbrechen "Kein lesbares pg_dump-Archiv: $file."
  for tabelle in _prisma_migrations TcmsProgramm AuditEvent; do
    tcms_dump_nennt_tabelle "$inhalt" "public $tabelle" || \
      tcms_restore_abbrechen "Der Dump enthaelt keine TCMS-Datenbank (Tabelle $tabelle fehlt): $file."
  done
  bestand="$(tcms_db_bestand)" || tcms_restore_abbrechen "Datenbankserver tcms-db antwortet nicht auf Abfragen."

  zeit="$(date -u +'%Y%m%dt%H%M%S')"
  begonnen="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
  case "$bestand" in
    fehlt) info "Keine Datenbank tcms vorhanden; Sicherung des bisherigen Stands entfaellt." ;;
    leer)
      info "Datenbank tcms ist leer; Sicherung des bisherigen Stands entfaellt."
      _TCMS_RESTORE_ALT="tcms_vor_restore_$zeit"
      ;;
    *)
      if run_backup_tcms "$ablage/$TCMS_PRE_RESTORE_DIR"; then
        info "Bisheriger TCMS-Stand gesichert: $_TCMS_BACKUP_FILE"
        _TCMS_RESTORE_ALT="tcms_vor_restore_$zeit"
        vorab="$_TCMS_BACKUP_FILE"
        # Die Sonde war gescheitert, die Datenbank ist aber lesbar.
        [[ "$bestand" != "unlesbar" ]] || bestand="$(tcms_db_bestand)" || \
          tcms_restore_abbrechen "Datenbankserver tcms-db antwortet nicht auf Abfragen."
      else
        tcms_restore_db_unlesbar || rc=$?
        case "$rc" in
          0)
            # Beschaedigt: kein Grund, die Wiederherstellung zu verweigern,
            # aber auch keiner, die Datenbank zu loeschen.
            bestand="unlesbar"
            _TCMS_RESTORE_ALT="tcms_ungesichert_$zeit"
            warn "Bisherige TCMS-Datenbank ist beschaedigt und laesst sich nicht sichern. Sie wird nicht geloescht, sondern bleibt als $_TCMS_RESTORE_ALT in tcms-db."
            ;;
          1) tcms_restore_abbrechen "Der bisherige TCMS-Stand ist lesbar, liess sich aber nicht nach $ablage/$TCMS_PRE_RESTORE_DIR sichern (freier Speicherplatz, Rechte)." ;;
          *) tcms_restore_abbrechen "Der bisherige TCMS-Stand liess sich nicht sichern, und der Datenbankserver antwortet nicht oder kann nicht schreiben (freier Speicherplatz im Volume von tcms-db)." ;;
        esac
      fi
      ;;
  esac
  if [[ "$bestand" != "schema" ]]; then
    # Wiederholung: Der Merker nennt weiter den Beginn des ersten Versuchs.
    ! tcms_restore_offen || begonnen="$(tcms_restore_merker_wert begonnen)"
    tcms_restore_merker_schreiben "$begonnen" "$file" "$vorab" || \
      tcms_restore_abbrechen "Merker $TCMS_RESTORE_STATE nicht schreibbar."
  fi

  sync_tcms_roles_from_env || tcms_restore_abbrechen "TCMS-Rollen konnten nicht angeglichen werden."
  _TCMS_RESTORE_PHASE=einspielen
  tcms_restore_einspielen "$file"
  tcms_restore_pruefen "des Dumps"
  _TCMS_RESTORE_PHASE=migrieren
  tcms_migrate_lauf "$TCMS_RESTORE_DB" || \
    tcms_restore_abbrechen "Migrationsschritt in der neuen Datenbank fehlgeschlagen (Exit ${_TCMS_MIGRATE_EXIT:-unbekannt, tcms-migrate startete nicht}; docs/operations/tcms-betrieb.md, Abschnitte 3 und 9)."
  tcms_restore_pruefen "nach dem Migrationsschritt"
  _TCMS_RESTORE_PHASE=tauschen
  tcms_restore_tauschen "$_TCMS_RESTORE_ALT" || tcms_restore_tausch_klaeren "Datenbanken konnten nicht getauscht werden."
  _TCMS_RESTORE_PHASE=eingesetzt
  rm -f -- "$TCMS_RESTORE_STATE" || tcms_restore_ende 1 "Die TCMS-Datenbank ist wiederhergestellt, aber der Merker $TCMS_RESTORE_STATE laesst sich nicht entfernen. Von Hand entfernen, dann: $TCMS_API_START"

  # Der beendete Container bleibt stehen (doctor) und nennt noch den frueheren
  # Namen der Datenbank, den es nicht mehr gibt: `docker start` scheiterte daran.
  # Zu migrieren ist hier nichts mehr.
  tcms_migrate_lauf tcms || \
    warn "tcms-migrate auf der eingesetzten Datenbank fehlgeschlagen (Exit ${_TCMS_MIGRATE_EXIT:-unbekannt}); ./taxtronik deploy wiederholt den Schritt."

  if ! tcms_restart_api; then
    tcms_restore_ende 1 "Die TCMS-Datenbank ist wiederhergestellt und geprueft, aber tcms-api ist nicht healthy (Diagnose oben, ohne Werte). Nach der Korrektur: $TCMS_API_START --force-recreate${_TCMS_RESTORE_ALT:+. Die bisherige Datenbank bleibt bis zum naechsten gelungenen Restore als $_TCMS_RESTORE_ALT in tcms-db}${vorab:+; zurueck zum bisherigen Stand: ./taxtronik tcms restore --file $vorab --confirm-overwrite $TCMS_RESTORE_CONFIRMATION}."
  fi
  tcms_restore_alte_loeschen || warn "Bisherige Datenbank tcms_vor_restore_* nicht geloescht (doctor nennt sie)."
  trap - EXIT HUP INT TERM
  exec {sperre}>&-
  dienstlauf_freigeben
  info "TCMS-Restore fertig: Datenbank aus $file, Rollen aus .env, Migrationsschritt erfolgreich${vorab:+; bisheriger Stand: $vorab}."
}

# ./taxtronik tcms backup [--zeitplan]: --zeitplan ist der taegliche Lauf aus
# der crontab (kk-tcms-s11): Dump in backups/tcms-zeitplan/, danach Rotation
# dort (neueste TCMS_BACKUP_KEEP behalten). Ohne Option wie bisher unter
# backups/, ohne Rotation. Der lokale Dump entsteht vor jedem Zugriff auf den
# Bucket, und rotiert wird auch nach gescheitertem Dump oder Upload: Der Lauf
# endet dann mit Fehler und ohne Stempel, laesst die Platte aber nicht
# volllaufen und schafft auf einer vollen wieder Platz.
cmd_tcms_backup() {
  local zeitplan=0 dest="" keep rc=0
  case "${1:-}" in
    "") ;;
    --zeitplan) zeitplan=1 ;;
    *) die "Nutzung: ./taxtronik tcms backup [--zeitplan]" ;;
  esac
  load_env
  [[ "$(tcms_deployment_mode)" == "managed" ]] || die "TCMS-Backup gilt fuer TCMS_DEPLOYMENT=managed."
  if (( zeitplan == 1 )); then
    keep="$(tcms_backup_keep)" || die "TCMS_BACKUP_KEEP muss eine Ganzzahl von 1 bis 365 sein."
    info "Zeitplan-Lauf der TCMS-Sicherung ($(date -u +'%Y-%m-%dT%H:%M:%SZ'))"
  fi
  prepare_backup_host_dir
  if (( zeitplan == 1 )); then
    dest="$(resolve_backup_host_dir)/$TCMS_BACKUP_SCHEDULE_DIR"
    if ! { mkdir -p "$dest" && chmod 0700 "$dest"; }; then
      die "Verzeichnis des Zeitplans nicht anlegbar: $dest"
    fi
  fi
  _TCMS_BACKUP_FILE=""
  backup_tcms_with_upload "$dest" || rc=$?
  # Die neuesten <keep> Dumps bleiben immer, auch ohne neuen. Eine leere,
  # fremde oder unlesbare Datenbank endete schon oben (die), ohne Rotation.
  if (( zeitplan == 1 )) && [[ -n "$_TCMS_BACKUP_FILE" || "$rc" != "0" ]]; then
    tcms_backup_rotate "$dest" "$keep" "${_TCMS_BACKUP_FILE##*/}" || die "Rotation der TCMS-Sicherungen fehlgeschlagen ($dest)."
  fi
  (( rc == 0 )) || die "TCMS-Backup fehlgeschlagen${_TCMS_BACKUP_FILE:+; nur lokal vorhanden: $_TCMS_BACKUP_FILE}."
  info "TCMS-Backup fertig: ${_TCMS_BACKUP_FILE:-kein Dump (noch keine Daten)}"
}

# ./taxtronik tcms backup-schedule [status|install|remove]
cmd_tcms_backup_schedule() {
  local sub="${1:-status}" rc=0 zeit
  load_env
  case "$sub" in
    install)
      [[ "$(tcms_deployment_mode)" == "managed" ]] || die "Zeitplan gilt fuer TCMS_DEPLOYMENT=managed."
      tcms_backup_schedule_install || die "TCMS-Zeitplan nicht eingetragen (Hinweis oben)."
      ;;
    remove) tcms_backup_schedule_remove || die "TCMS-Zeitplan nicht entfernt." ;;
    status)
      printf 'Modus            : %s\n' "$(tcms_deployment_mode 2>/dev/null || printf 'ungueltig')"
      printf 'Planung          : %s\n' "$(tcms_backup_schedule_mode 2>/dev/null || printf 'ungueltig (TCMS_BACKUP_SCHEDULE)')"
      tcms_backup_schedule_installed || rc=$?
      case "$rc" in
        0) printf 'Zeitplan         : eingetragen (%s Host-Zeit)\n' "$TCMS_BACKUP_SCHEDULE_TIME" ;;
        2) printf 'Zeitplan         : crontab fehlt\n' ;;
        3) printf 'Zeitplan         : crontab nicht lesbar oder TCMS-Markierung unklar\n' ;;
        *) printf 'Zeitplan         : fehlt (./taxtronik tcms backup-schedule install)\n' ;;
      esac
      printf 'Aufbewahrung     : lokal %s Sicherungen in %s/, Bucket 90 Tage\n' \
        "$(tcms_backup_keep 2>/dev/null || printf 'ungueltig')" "$TCMS_BACKUP_SCHEDULE_DIR"
      if zeit="$(tcms_backup_stamp_time)"; then
        printf 'Letzte Sicherung : %s\n' "$(tcms_format_epoch "$zeit")"
      else
        printf 'Letzte Sicherung : keine erfasst\n'
      fi
      ;;
    *) die "Nutzung: ./taxtronik tcms backup-schedule [status|install|remove]" ;;
  esac
}
