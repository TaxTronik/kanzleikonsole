#!/usr/bin/env bash
# =============================================================================
# Backups — Teil der Operator-CLI (./taxtronik).
#
# Host-Backupverzeichnis, DB-, n8n-, TCMS- und Object-Store-Backup, versiegeltes
# Full-Backup mit Cold-Volumes, Offsite-Upload, S3-Preflight und die
# backup-Kommandos.
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

resolve_backup_host_dir() {
  local dir="${BACKUP_HOST_DIR:-../../backups}"
  if [[ "$dir" == /* ]]; then
    printf '%s\n' "$dir"
  else
    # Compose loest relative Bind-Mounts relativ zum Compose-File auf.
    # shellcheck disable=SC2153 # ROOT setzt scripts/ops-lib.sh (Repository-Wurzel)
    (cd "$ROOT/infra/compose" && mkdir -p "$dir" && cd "$dir" && pwd -P)
  fi
}

prepare_backup_host_dir() {
  local dir mode=0770
  dir="$(resolve_backup_host_dir)"
  info "Backup-Verzeichnis vorbereiten: $dir"
  mkdir -p "$dir" || die "Backup-Verzeichnis konnte nicht angelegt werden: $dir"
  # Das Durchgangsrecht aus run_backup_dir_init bleibt, sonst startete der Worker
  # nach dem naechsten Neustart des Hosts nicht mehr.
  [[ "$(stat -c '%a' "$dir" 2>/dev/null || stat -f '%Lp' "$dir")" != *771 ]] || mode=0771
  chmod "$mode" "$dir" 2>/dev/null || warn "chmod $mode fuer $dir fehlgeschlagen."
  # Linux-Prod: node-User im Container hat UID/GID 1000. Wenn der Operator kein
  # chown darf, korrigiert backup-dir-init den Bind-Mount im Container.
  chown 1000:1000 "$dir" 2>/dev/null || true
}

run_backup_dir_init() {
  local dir drill
  prepare_backup_host_dir
  # Der Worker bindet nur dieses Unterverzeichnis ein. Kann backup-dir-init es nicht
  # anlegen (NFS mit root_squash), koennte Docker es auch nicht: Der Worker startete
  # nicht. Anlegen darf es dort der Operator.
  dir="$(resolve_backup_host_dir)"
  drill="$dir/restore-drill"
  if [[ ! -d "$drill" ]] && mkdir -m 0700 "$drill" 2>/dev/null; then
    chown 1000:1000 "$drill" 2>/dev/null || true
  fi
  info "Backup-Bind-Mount fuer den Worker berechtigen"
  docker rm -f taxtronik-backup-dir-init >/dev/null 2>&1 || true
  compose run --rm --no-deps backup-dir-init >/dev/null || {
    warn "backup-dir-init konnte den Bind-Mount nicht korrigieren. Pruefe BACKUP_HOST_DIR-Rechte, falls der Worker nicht startet oder sein Restore-Drill mit EACCES scheitert."
    # Bei root_squash fehlt auch Docker der Durchgang zu restore-drill. o+x erlaubt nur
    # ihn, kein Auflisten; Dumps (0600) und Exporte (0700) bleiben durch eigene Rechte
    # geschuetzt. Gelingt backup-dir-init, setzt es wieder 0770.
    chmod o+x "$dir" 2>/dev/null || true
  }
}

run_backup() {
  local backup_dir="${1:-}"
  require_cmd pnpm
  info "Backup starten"
  # Der Runner laeuft als Host-Prozess. Ein BACKUP_LOCAL_DIR aus einer aelteren
  # .env nennt einen Containerpfad (/app/backups) und gilt hier nicht. Normale
  # CLI-/Update-Laeufe verwenden BACKUP_HOST_DIR; Full-Backups koennen weiterhin
  # ein isoliertes Staging-Verzeichnis explizit uebergeben.
  if [[ -z "$backup_dir" ]]; then
    backup_dir="$(resolve_backup_host_dir)" || return $?
  fi
  mkdir -p "$backup_dir" || {
    warn "Backup-Verzeichnis konnte nicht angelegt werden: $backup_dir"
    return 1
  }
  backup_dir="$(cd "$backup_dir" && pwd -P)" || return $?
  [[ -w "$backup_dir" ]] || {
    warn "Backup-Verzeichnis ist fuer den Operator nicht beschreibbar: $backup_dir"
    return 1
  }
  # .prisma/client fuer den Host-tsx-Runner erzeugen. pnpm 11 + Monorepo führt
  # den @prisma/client-Postinstall nicht zuverlässig aus (Schema liegt in
  # packages/db) — sonst "Cannot find module '.prisma/client/default'".
  generate_prisma_client_for_host_tools || return $?
  # pg_dump-Escape-Hatch: falls der Host kein postgresql-client hat (Standard
  # bei Docker-Compose-Only-Setup), pg_dump aus dem laufenden Postgres-Container
  # nutzen. Client-Major passt dann garantiert zum Server (kein apt/Papierkram).
  # runner.ts liest PG_DUMP_PATH gezielt aus (siehe Kopfkommentar dort).
  if ! command -v pg_dump >/dev/null 2>&1; then
    export PG_DUMP_PATH="$ROOT/infra/scripts/pg_dump-via-container.sh"
    info "pg_dump fehlt auf dem Host -> nutze pg_dump aus dem Postgres-Container (PG_DUMP_PATH)."
  fi
  # Der Dump entsteht zuerst lokal. Ein gestoerter Object Store verhindert ihn
  # nicht; der Runner endet dann mit dem gescheiterten Upload als Fehler.
  ( ensure_s3_ready_for_backup ) || \
    warn "Object Store nicht bereit (Meldung oben). Der Dump entsteht lokal unter $backup_dir; ohne Upload endet die Sicherung mit Fehler."
  ( cd "$ROOT" && BACKUP_LOCAL_DIR="$backup_dir" pnpm --filter @taxtronik/web backup:run )
}

# P2-21: n8n-Datenbank sichern (Credentials/Ausführungshistorie). Die App-DB
# (taxtronik) deckt run_backup ab; die separate `n8n`-Postgres-DB fehlte im
# Backup. Dump landet als Custom-Format im lokalen Backup-Verzeichnis.
# Wiederherstellung manuell: pg_restore -h 127.0.0.1 -U n8n -d n8n <dump>
# (plus n8n_data-Volume; N8N_ENCRYPTION_KEY muss zum Dump passen).
run_backup_n8n() (
  local dest="${1:-${BACKUP_LOCAL_DIR:-$ROOT/backups}}" out partial
  mkdir -p -- "$dest" || return 1
  out="$dest/n8n-db-$(date -u +'%Y%m%dT%H%M%SZ').dump"
  partial="$(mktemp -- "$dest/.n8n-db-XXXXXXXX")" || return 1
  trap 'rm -f -- "$partial"' EXIT
  info "n8n-Datenbank sichern -> $out"
  # Secret nur im Prozess-Env (nicht in der Container-argv, vgl. P3-2).
  PGPASSWORD="${N8N_DB_PASSWORD:-n8n}" docker exec -i -e PGPASSWORD taxtronik-postgres \
    pg_dump -h 127.0.0.1 -U n8n -d n8n -Fc > "$partial" || return 1
  if [[ ! -s "$partial" ]] || ! docker exec -i taxtronik-postgres pg_restore --list < "$partial" >/dev/null; then
    warn "n8n-Dump ist kein lesbares pg_dump-Archiv."
    return 1
  fi
  # Erst das geprüfte Archiv veröffentlichen. Ein gleichzeitiger Lauf oder
  # ein bereits vorhandener Dump derselben Sekunde behält seine Datei.
  ln -T -- "$partial" "$out" || return 1
  info "n8n-Datenbank gesichert ($(du -h "$out" 2>/dev/null | cut -f1))."
)

# TCMS Stufe 2: Dump der verwalteten TCMS-Datenbank mit pg_dump im Container
# (Custom-Format mit Eigentuemern und Rechten, damit ein Restore tcms_owner als
# Eigentuemer und die Rechte von tcms_app wiederherstellt). Datei 0600 plus
# SHA-256 daneben; das Archiv wird vor dem Ablegen mit pg_restore --list
# gelesen. Kein Passwort: pg_dump laeuft im Container ueber den lokalen Socket.
# Setzt _TCMS_BACKUP_FILE.
run_backup_tcms() {
  local dest="$1" name stamp suffix
  _TCMS_BACKUP_FILE=""
  [[ "$(tcms_deployment_mode)" == "managed" ]] || return 0
  [[ "$(docker inspect --format '{{.State.Running}}' "$TCMS_DB_CONTAINER" 2>/dev/null || true)" == "true" ]] || {
    warn "tcms-db laeuft nicht; TCMS-Backup nicht moeglich."
    return 1
  }
  mkdir -p -- "$dest" || { warn "Backup-Verzeichnis nicht anlegbar: $dest"; return 1; }
  stamp="$(date -u +'%Y%m%d-%H%M%S')" || return 1
  suffix="$(rand_b64 4 | tr -dc 'a-zA-Z0-9' | cut -c1-5)" || return 1
  [[ "$suffix" =~ ^[a-zA-Z0-9]{1,5}$ ]] || return 1
  name="tcms-db-$stamp-$suffix.dump"
  info "TCMS-Datenbank sichern -> $dest/$name"
  publish_tcms_dump "$dest" "$name" || return 1
  _TCMS_BACKUP_FILE="$dest/$name"
}

publish_tcms_dump() (
  local dest="$1" name="$2" stage
  umask 077
  stage="$(mktemp -d -- "$dest/.tcms-db-XXXXXXXX")" || return 1
  # shellcheck disable=SC2317 # Der EXIT-Trap ruft die Aufraeumfunktion auf.
  cleanup_tcms_dump() {
    # Nur die eigene Beidatei entfernen, falls der abschließende Link scheitert.
    if [[ "$stage/$name.sha256" -ef "$dest/$name.sha256" && ! "$stage/$name" -ef "$dest/$name" ]]; then
      rm -f -- "$dest/$name.sha256"
    fi
    rm -f -- "$stage/$name" "$stage/$name.sha256"
    # Nach einem Signal laeuft das Aufraeumen auch noch als EXIT-Trap.
    [[ ! -d "$stage" ]] || rmdir -- "$stage"
  }
  trap cleanup_tcms_dump EXIT
  trap 'cleanup_tcms_dump; exit 1' HUP INT TERM
  if ! docker exec "$TCMS_DB_CONTAINER" pg_dump -U tcms -d tcms --format=custom --compress=6 >"$stage/$name"; then
    warn "pg_dump der TCMS-Datenbank fehlgeschlagen (Meldung oben); Datenbank und Ablage $dest pruefen."
    return 1
  fi
  if [[ ! -s "$stage/$name" ]] || ! docker exec -i "$TCMS_DB_CONTAINER" pg_restore --list <"$stage/$name" >/dev/null; then
    warn "TCMS-Dump ist kein lesbares pg_dump-Archiv."
    return 1
  fi
  ( cd -- "$stage" && sha256sum -- "$name" >"$name.sha256" ) || return 1
  [[ ! -e "$dest/$name" && ! -L "$dest/$name" ]] || return 1
  # Erst der Dumpname macht die Sicherung für Restore und Rotation sichtbar.
  # Beide Links sind exklusiv, auch bei einer Namenskollision paralleler Läufe.
  ln -T -- "$stage/$name.sha256" "$dest/$name.sha256" &&
    ln -T -- "$stage/$name" "$dest/$name"
)

# Wie der Hauptdump in den Backup-Bucket (gleiche 90-Tage-Lifecycle-Regel),
# Schluessel tcmsdump/JJJJ/MM/TT/<datei>. S3-Zugang nur als Prozess-Env, im
# Container per Name durchgereicht (P3-2). Die Pruefsummen-Beidatei geht mit:
# Ein Restore aus dem Bucket verlangt sie (Red-Team-Hinweis Stufe 2).
upload_tcms_backup() {
  local file="$1" name day
  [[ -f "$file" && -f "$file.sha256" ]] || return 1
  name="$(basename "$file")"
  day="$(date -u +'%Y/%m/%d')"
  info "TCMS-Dump in den Backup-Bucket laden: s3://${S3_BUCKET_BACKUPS:-backups}/tcmsdump/$day/$name"
  AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" \
  AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" \
  AWS_DEFAULT_REGION="${S3_REGION:-us-east-1}" \
  docker run --rm \
    --network taxtronik \
    -e AWS_ACCESS_KEY_ID \
    -e AWS_SECRET_ACCESS_KEY \
    -e AWS_DEFAULT_REGION \
    -v "$(dirname "$file"):/backup:ro" \
    "${TAXTRONIK_AWS_CLI_IMAGE:-$AWS_CLI_IMAGE_DEFAULT}" \
    --endpoint-url "${BACKUP_OBJECT_ENDPOINT:-http://seaweedfs:8333}" \
    s3 cp /backup/ "s3://${S3_BUCKET_BACKUPS:-backups}/tcmsdump/$day/" --recursive \
    --exclude '*' --include "$name" --include "$name.sha256" --only-show-errors
}

# Upload; scheitert er, den Object Store pruefen (laedt SeaweedFS neu, wenn er
# die Zugangsdaten der .env ablehnt) und einmal wiederholen. Der Dump liegt da
# schon lokal: Ein nicht erreichbarer Bucket verhindert keine Sicherung.
tcms_backup_hochladen() {
  upload_tcms_backup "$1" && return 0
  warn "Upload des TCMS-Dumps fehlgeschlagen; Object Store pruefen und einmal wiederholen."
  ( ensure_s3_ready_for_backup ) && upload_tcms_backup "$1"
}

# Dumps, die ein frueherer Lauf nur lokal ablegen konnte (<dump>.nur-lokal),
# nachladen. Scheitert das, bleiben sie markiert; der neue Dump ist im Bucket.
tcms_backup_nachladen() {
  local merker dump
  for merker in "$1"/tcms-db-*.dump.nur-lokal; do
    [[ -e "$merker" ]] || continue
    dump="${merker%.nur-lokal}"
    if [[ -f "$dump" ]] && ! upload_tcms_backup "$dump"; then
      warn "Aeltere TCMS-Dumps in $1 sind noch nicht im Bucket; der naechste Lauf versucht es erneut."
      return 0
    fi
    rm -f -- "$merker"
  done
}

# Gibt es noch keine TCMS-Daten (Volume fehlt), gibt es nichts zu sichern.
# Compose nutzt auch ein von Hand angelegtes oder zurueckgespieltes Volume, dem
# seine Labels fehlen; dann zaehlt der Name.
tcms_database_volume_exists() {
  local volumes
  volumes="$(docker volume ls -q --filter 'label=com.docker.compose.volume=tcms-db-data')" ||
    die "TCMS-Datenvolumes konnten nicht abgefragt werden."
  [[ -z "$volumes" ]] || return 0
  volumes="$(docker volume ls -q)" || die "TCMS-Datenvolumes konnten nicht abgefragt werden."
  grep -qxF -- "$(_compose_project_name)_tcms-db-data" <<<"$volumes"
}

# tcms-db fuer eine Sicherung bereitstellen; startet den Container bei Bedarf
# (aendert keine Daten). rc 1: noch keine TCMS-Daten (Volume fehlt oder
# Datenbank vor dem ersten Start). Ein leerer oder unfertiger Stand ist nie
# eine Sicherung. $1: Folge in der Abbruchmeldung.
tcms_prepare_db_for_backup() {
  local folge="${1:-Kein TCMS-Backup.}"
  tcms_assert_kein_offener_restore "$folge"
  if ! tcms_database_volume_exists; then
    tcms_assert_erster_start "$folge"
    return 1
  fi
  if [[ "$(docker inspect --format '{{.State.Running}}' "$TCMS_DB_CONTAINER" 2>/dev/null || true)" != "true" ]]; then
    compose --profile tcms up -d --no-deps tcms-db || die "tcms-db konnte fuer das Backup nicht gestartet werden."
  fi
  tcms_wait_db_healthy
  tcms_db_mit_schema "$folge"
}

# TCMS-Dump wie der Hauptdump: lokal unter backups/ und im Backup-Bucket.
# Mit Ziel (kk-tcms-s11): taeglicher Lauf des Zeitplans in sein eigenes
# Unterverzeichnis, danach Rotation nur dort. Nach dem Upload haelt
# TCMS_BACKUP_STAMP Zeitpunkt und Datei fest (fuer doctor). Bis dahin
# kennzeichnet <dump>.nur-lokal einen Dump, der noch nicht im Bucket ist.
# _TCMS_BACKUP_FILE nennt den geprueften lokalen Dump auch nach
# gescheitertem Upload.
# shellcheck disable=SC2120 # Ziel optional: restore.sh uebergibt es, alle anderen Aufrufer nutzen das Standardverzeichnis
backup_tcms_with_upload() {
  local dest="${1:-}"
  [[ "$(tcms_deployment_mode)" == "managed" ]] || return 0
  if ! tcms_prepare_db_for_backup; then
    info "Noch keine TCMS-Daten vorhanden; TCMS-Backup entfaellt."
    return 0
  fi
  [[ -n "$dest" ]] || dest="$(resolve_backup_host_dir)" || return 1
  run_backup_tcms "$dest" || return 1
  : >"$_TCMS_BACKUP_FILE.nur-lokal" || return 1
  tcms_backup_hochladen "$_TCMS_BACKUP_FILE" || {
    warn "TCMS-Dump liegt lokal ($_TCMS_BACKUP_FILE), der Upload in den Backup-Bucket ist fehlgeschlagen."
    return 1
  }
  rm -f -- "$_TCMS_BACKUP_FILE.nur-lokal"
  tcms_backup_nachladen "$dest"
  tcms_backup_stamp_write "$_TCMS_BACKUP_FILE" || warn "Zeitpunkt der TCMS-Sicherung nicht festgehalten ($TCMS_BACKUP_STAMP)."
}

# ---------------------------------------------------------------------------
# Zeitplan der TCMS-Sicherung (kk-tcms-s11 Punkt 6).
#
# Die kanzleikonsole sichert ihre Datenbank taeglich automatisch (Worker-Job
# backup-run, 01:00 UTC, Staleness-Alarm nach 26 h im health-alert). Der Worker
# erreicht die TCMS-Datenbank wegen der Netztrennung absichtlich nicht; den
# taeglichen TCMS-Lauf plant deshalb die Operator-CLI als Host-Cron
# (`./taxtronik tcms backup --zeitplan`, 01:30 Host-Zeit, nach dem Hauptdump),
# automatisch bei `tcms setup managed`, deploy und update, entfernt bei
# disable/external. Abschalten nur ausdruecklich: TCMS_BACKUP_SCHEDULE=off
# (eigene Planung, doctor prueft dann nur das Alter).
#
# Aufbewahrung wie beim Hauptdump: im Backup-Bucket 90 Tage (Lifecycle
# expire-backups-90d, alle Praefixe); lokal haelt der Zeitplan in
# backups/tcms-zeitplan/ die neuesten TCMS_BACKUP_KEEP Sicherungen (Standard
# 14) und loescht aeltere Paare (Dump + .sha256) – auch wenn Dump oder Upload
# scheitern (sonst liefe oder bliebe die Platte voll), und nur in diesem
# Verzeichnis. Manuelle, Update- und Vor-Migrations-Dumps unter backups/ bleiben
# unberuehrt.
# doctor warnt, wenn die letzte TCMS-Sicherung aelter als 26 h ist (wie der
# Staleness-Alarm der Hauptdatenbank).
# ---------------------------------------------------------------------------
TCMS_BACKUP_SCHEDULE_BEGIN="# >>> taxtronik tcms-backup (verwaltet von ./taxtronik, nicht von Hand aendern) >>>"
TCMS_BACKUP_SCHEDULE_END="# <<< taxtronik tcms-backup <<<"
TCMS_BACKUP_SCHEDULE_TIME="30 1 * * *"
TCMS_BACKUP_SCHEDULE_DIR="tcms-zeitplan"
TCMS_BACKUP_KEEP_DEFAULT=14
# shellcheck disable=SC2034 # liest doctor.sh (Warnung bei zu alter TCMS-Sicherung)
TCMS_BACKUP_MAX_AGE_SECONDS=$((26 * 60 * 60))

# Zugriff auf die crontab des ausfuehrenden Benutzers nur ueber diese beiden
# Funktionen (Tests ersetzen sie; nie die echte crontab im Test).
tcms_crontab_available() { command -v crontab >/dev/null 2>&1; }
tcms_crontab() { crontab "$@"; }

# TCMS_BACKUP_SCHEDULE: leer/auto (Zeitplan der CLI) oder off.
tcms_backup_schedule_mode() {
  case "${TCMS_BACKUP_SCHEDULE:-auto}" in
    ""|auto) printf 'auto\n' ;;
    off) printf 'off\n' ;;
    *) return 1 ;;
  esac
}

# TCMS_BACKUP_KEEP: 1-365 lokale Sicherungen des Zeitplans.
tcms_backup_keep() {
  local keep="${TCMS_BACKUP_KEEP:-$TCMS_BACKUP_KEEP_DEFAULT}"
  [[ "$keep" =~ ^[1-9][0-9]{0,2}$ ]] && (( keep <= 365 )) || return 1
  printf '%s\n' "$keep"
}

# Cron-Zeile: cd in den Checkout, Lauf mit --zeitplan, Ausgabe des letzten
# Laufs (ohne Werte) ins Protokoll des Zeitplans. cron behandelt % als
# Zeilenende und die Zeile laeuft unter /bin/sh: Pfade mit ', %, Zeilenumbruch
# oder Backslash werden abgewiesen statt falsch maskiert.
tcms_backup_cron_line() {
  local root="$1" log="$2" pfad
  for pfad in "$root" "$log"; do
    case "$pfad" in
      *"'"*|*%*|*$'\n'*|*\\*|"") return 1 ;;
    esac
  done
  printf "%s cd '%s' && ./taxtronik tcms backup --zeitplan >'%s' 2>&1\n" \
    "$TCMS_BACKUP_SCHEDULE_TIME" "$root" "$log"
}

# crontab liefert auch bei Lesefehlern Status 1. Nur die ausdrückliche
# Meldung für eine fehlende Benutzertabelle erlaubt eine Erstinstallation.
tcms_crontab_read() (
  local errors table status
  errors="$(mktemp)" || return 1
  trap 'rm -f -- "$errors"' EXIT
  if table="$(LC_ALL=C tcms_crontab -l 2>"$errors")"; then
    printf '%s\n' "$table"
    return 0
  else
    status=$?
  fi
  if [[ "$status" == 1 && -z "$table" && "$(<"$errors")" =~ ^no\ crontab\ for\ [^[:space:]]+$ ]]; then
    return 0
  fi
  warn "Bestehende crontab konnte nicht gelesen werden." >&2
  return 1
)

# Prüft beide Markierungen, bevor ein Aufrufer die fremden Jobs zurückschreibt.
# Die Argumente inside/outside wählen die Zeilen des bzw. außerhalb des Blocks.
tcms_crontab_part() {
  awk -v part="$1" -v b="$TCMS_BACKUP_SCHEDULE_BEGIN" -v e="$TCMS_BACKUP_SCHEDULE_END" '
    $0 == b { if (seen) exit 1; seen = inside = 1; next }
    $0 == e { if (!inside) exit 1; inside = 0; next }
    (part == "inside") == (inside == 1) { print }
    END { if (inside) exit 1 }
  ' || { warn "Unvollstaendige oder mehrfache TCMS-Markierung in der crontab." >&2; return 1; }
}

# Verwalteter Block in der crontab: 0 = eingetragen (Zeile wie erwartet),
# 1 = fehlt bzw. abweichend, 2 = kein crontab-Programm, 3 = nicht lesbar/zuordenbar.
tcms_backup_schedule_installed() {
  local line block table
  tcms_crontab_available || return 2
  line="$(tcms_backup_cron_line "$ROOT" "$(tcms_backup_schedule_log)")" || return 1
  table="$(tcms_crontab_read)" || return 3
  block="$(tcms_crontab_part inside <<<"$table")" || return 3
  [[ "$block" == "$line" ]]
}

tcms_backup_schedule_log() {
  printf '%s/%s/zeitplan.log\n' "$(resolve_backup_host_dir)" "$TCMS_BACKUP_SCHEDULE_DIR"
}

# Traegt den Zeitplan ein bzw. aktualisiert ihn (idempotent). Nur managed.
tcms_backup_schedule_install() {
  local line log rest table block
  [[ "$(tcms_deployment_mode)" == "managed" ]] || { warn "TCMS-Zeitplan nur bei TCMS_DEPLOYMENT=managed."; return 1; }
  tcms_crontab_available || { warn "crontab fehlt; TCMS-Sicherung nicht geplant (cron installieren oder eigene Planung, TCMS_BACKUP_SCHEDULE=off)."; return 1; }
  log="$(tcms_backup_schedule_log)" || return 1
  line="$(tcms_backup_cron_line "$ROOT" "$log")" || { warn "Pfad des Checkouts bzw. der Sicherungen ist fuer cron ungeeignet (', %, Zeilenumbruch); TCMS-Sicherung bitte selbst planen."; return 1; }
  mkdir -p "$(dirname "$log")" || return 1
  chmod 0700 "$(dirname "$log")" 2>/dev/null || true
  table="$(tcms_crontab_read)" || return 1
  block="$(tcms_crontab_part inside <<<"$table")" || return 1
  if [[ "$block" == "$line" ]]; then
    info "TCMS-Sicherung ist geplant (taeglich, $TCMS_BACKUP_SCHEDULE_TIME Host-Zeit)."
    return 0
  fi
  rest="$(tcms_crontab_part outside <<<"$table")" || return 1
  { [[ -z "$rest" ]] || printf '%s\n' "$rest"
    printf '%s\n%s\n%s\n' "$TCMS_BACKUP_SCHEDULE_BEGIN" "$line" "$TCMS_BACKUP_SCHEDULE_END"
  } | tcms_crontab - || { warn "crontab konnte nicht geschrieben werden; TCMS-Sicherung nicht geplant."; return 1; }
  info "TCMS-Sicherung geplant: taeglich ($TCMS_BACKUP_SCHEDULE_TIME Host-Zeit), Protokoll des letzten Laufs in $log."
}

# Entfernt nur den verwalteten Block; andere Eintraege bleiben.
tcms_backup_schedule_remove() {
  local rest table
  tcms_crontab_available || return 0
  table="$(tcms_crontab_read)" || return 1
  rest="$(tcms_crontab_part outside <<<"$table")" || return 1
  grep -Fqx -- "$TCMS_BACKUP_SCHEDULE_BEGIN" <<<"$table" || return 0
  if [[ -z "$rest" ]]; then
    tcms_crontab -r 2>/dev/null || printf '' | tcms_crontab -
  else
    printf '%s\n' "$rest" | tcms_crontab -
  fi || { warn "TCMS-Zeitplan konnte nicht entfernt werden (crontab)."; return 1; }
  info "TCMS-Zeitplan entfernt."
}

# deploy/update/setup managed: Zeitplan sicherstellen, ohne den Lauf
# abzubrechen (fehlt cron, meldet doctor den fehlenden Zeitplan).
tcms_ensure_backup_schedule() {
  local mode
  [[ "$(tcms_deployment_mode)" == "managed" ]] || return 0
  mode="$(tcms_backup_schedule_mode)" || { warn "TCMS_BACKUP_SCHEDULE ist ungueltig (auto|off); Zeitplan unveraendert."; return 0; }
  if [[ "$mode" == "off" ]]; then
    info "TCMS-Zeitplan abgeschaltet (TCMS_BACKUP_SCHEDULE=off); Sicherung bitte selbst planen (./taxtronik tcms backup)."
    return 0
  fi
  tcms_backup_schedule_install || true
}

# Zeitpunkt (UTC-Epoche) und Datei der letzten erfolgreichen TCMS-Sicherung
# (lokal + Bucket), atomar und 0600; keine Geheimnisse.
tcms_backup_stamp_write() {
  local inhalt
  printf -v inhalt 'zeit=%s\ndatei=%s\n' "$(tcms_now)" "$(basename "$1")"
  datei_ersetzen "$TCMS_BACKUP_STAMP" "$inhalt"
}

# Epoche der letzten Sicherung; rc 1 ohne bzw. mit ungueltigem Stempel.
tcms_backup_stamp_time() {
  local zeit
  [[ -f "$TCMS_BACKUP_STAMP" ]] || return 1
  zeit="$(sed -n 's/^zeit=\([0-9]\{1,12\}\)$/\1/p' "$TCMS_BACKUP_STAMP" | head -n1)"
  [[ -n "$zeit" ]] || return 1
  printf '%s\n' "$zeit"
}

# rc 0: Der Sicherungsstempel nennt einen Dump ohne jede Tabelle, und die
# TCMS-Datenbank ist leer. Auf diesem Host liegt der Dump daneben, im
# Full-Backup nicht: Ein neuer Host verlangte sonst einen Restore, fuer den es
# keinen Dump gibt. Im Zweifel rc 1, der Stempel bleibt im Archiv.
full_backup_tcms_stempel_widerlegt() {
  local rc=0
  [[ "$(tcms_deployment_mode)" == "managed" ]] || return 1
  [[ "$(tcms_db_bestand 2>/dev/null || true)" == "leer" ]] || return 1
  tcms_sicherungsbeleg >/dev/null || rc=$?
  (( rc == 1 ))
}

# Host ohne Stempel (Zeitplan aus, Bucket nie erreicht): Der TCMS-Dump in der
# Nutzlast $1 belegt dasselbe. Der Stempel entsteht nur im Archiv; am Host
# meldet doctor die fehlende Sicherung weiter.
full_backup_tcms_stempel_aus_dump() {
  local dump TCMS_BACKUP_STAMP="$1/.taxtronik.tcms-backup-stamp"
  for dump in "$1"/database/tcms-db-*.dump; do
    [[ -f "$dump" ]] || continue
    tcms_backup_stamp_write "$dump" || die "Sicherungsstempel des Tax-CMS konnte nicht in das Full-Backup geschrieben werden."
    return 0
  done
}

# Lokale Rotation des Zeitplans: die neuesten <keep> Paare behalten. Nur
# vollstaendige Dateinamen des Dumps (tcms-db-JJJJMMTT-HHMMSS-xxxxx.dump), die
# Reihenfolge ergibt sich aus dem Zeitstempel im Namen. $3: Dump des laufenden
# Laufs; er zaehlt mit und bleibt immer (auch nach einer Uhrumstellung).
tcms_backup_rotate() {
  local dir="$1" keep="$2" aktuell="${3:-}" file name count=0 hinweis
  local -a namen=()
  [[ -d "$dir" ]] || return 0
  for file in "$dir"/tcms-db-*.dump; do
    [[ -f "$file" ]] || continue
    name="${file##*/}"
    [[ "$name" =~ ^tcms-db-[0-9]{8}-[0-9]{6}-[A-Za-z0-9]{1,5}\.dump$ ]] || continue
    if [[ "$name" == "$aktuell" ]]; then count=1; continue; fi
    namen+=("$name")
  done
  (( ${#namen[@]} + count > keep )) || return 0
  while IFS= read -r name; do
    count=$((count + 1))
    (( count > keep )) || continue
    hinweis=""
    [[ ! -e "$dir/$name.nur-lokal" ]] || hinweis=" (war nicht im Bucket)"
    rm -f -- "$dir/$name" "$dir/$name.sha256" "$dir/$name.nur-lokal" || return 1
    info "Alte TCMS-Sicherung entfernt: $name$hinweis"
  done < <(printf '%s\n' "${namen[@]}" | LC_ALL=C sort -r)
}

object_store_backup_buckets() {
  local bucket
  local -a buckets=("${S3_BUCKET_GOBD:-gobd}" "${S3_BUCKET_GWG:-gwg}" "${S3_BUCKET_GENERAL:-general}" "${S3_BUCKET_STAFF_PRIVATE:-staff-private}")
  if [[ -n "${BACKUP_OBJECT_BUCKETS:-}" ]]; then
    IFS=$' \t' read -r -a buckets <<< "${BACKUP_OBJECT_BUCKETS//$'\n'/ }"
  fi
  (( ${#buckets[@]} > 0 )) || { warn "Bucket-Liste fuer den Export ist leer." >&2; return 1; }
  for bucket in "${buckets[@]}"; do
    # Jeder Bucket entspricht genau einem Unterverzeichnis neben den beiden Inventardateien.
    if [[ ! "$bucket" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ || "$bucket" == buckets.txt || "$bucket" == manifest.txt ]]; then
      warn "Ungueltiger oder reservierter Bucket-Name fuer den Export." >&2
      return 1
    fi
  done
  printf '%s\n' "${buckets[@]}"
}

run_backup_files() {
  require_cmd docker
  local host_dir stamp dest bucket buckets endpoint buckets_file manifest
  buckets="$(object_store_backup_buckets)" || return 1
  prepare_backup_host_dir
  host_dir="$(resolve_backup_host_dir)"
  stamp="$(date -u +'%Y%m%d-%H%M%S')"
  dest="${1:-$host_dir/object-store/$stamp}"
  if [[ -z "${1:-}" ]]; then
    mkdir -p -- "$host_dir/object-store" && mkdir -m 0700 -- "$dest" || return 1
  else
    mkdir -p -- "$dest" && chmod 0700 -- "$dest" || return 1
  fi

  endpoint="${BACKUP_OBJECT_ENDPOINT:-http://seaweedfs:8333}"
  buckets_file="$dest/buckets.txt"
  : > "$buckets_file" || return 1

  info "Kanzleidateien aus SeaweedFS exportieren: $dest"
  info "Hinweis: Dies ist eine Byte-Kopie der Buckets. Fuer Object-Lock-/Versioning-Metadaten zusaetzlich SeaweedFS-Replikation oder Volume-Snapshots nutzen."

  while IFS= read -r bucket; do
    [[ -z "$bucket" ]] && continue
    printf '%s\n' "$bucket" >> "$buckets_file" || return 1
    info "Bucket exportieren: $bucket"
    # P3-2: Secrets NICHT als `-e VAR=wert` (landet in der Container-argv, per
    # `docker inspect`/`ps` lesbar) — stattdessen im Prozess-Env setzen und per
    # `-e VAR` (ohne Wert) durchreichen. Docker liest den Wert dann aus dem Env.
    # Mit der UID des Betreibers: Dateien von root koennte er ohne root nicht loeschen.
    AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" \
    AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" \
    AWS_DEFAULT_REGION="${S3_REGION:-us-east-1}" \
    docker run --rm \
      --user "$(id -u):$(id -g)" \
      --network taxtronik \
      -e HOME=/tmp \
      -e AWS_ACCESS_KEY_ID \
      -e AWS_SECRET_ACCESS_KEY \
      -e AWS_DEFAULT_REGION \
      -v "$dest:/backup" \
      "${TAXTRONIK_AWS_CLI_IMAGE:-$AWS_CLI_IMAGE_DEFAULT}" \
      --endpoint-url "$endpoint" s3 sync "s3://$bucket" "/backup/$bucket" --only-show-errors || {
        warn "Object-Store-Export fuer Bucket $bucket fehlgeschlagen."
        return 1
      }
  done <<<"$buckets"

  manifest="$(
    printf 'created_utc=%s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
    printf 'endpoint=%s\n' "$endpoint"
    printf 'buckets='
    paste -sd, "$buckets_file"
  )" || return 1
  datei_ersetzen "$dest/manifest.txt" "$manifest"$'\n' || {
    warn "manifest.txt des Object-Store-Exports konnte nicht geschrieben werden: $dest"
    return 1
  }
  info "Kanzleidateien-Export fertig: $dest"
}

container_named_volume() {
  local container="$1" destination="$2"
  docker inspect -f "{{range .Mounts}}{{if eq .Destination \"$destination\"}}{{.Name}}{{end}}{{end}}" \
    "$container" 2>/dev/null || true
}

snapshot_named_volume() {
  local volume="$1" output_dir="$2" archive_name="$3"
  [[ -n "$volume" ]] || { warn "Docker-Volume fuer $archive_name nicht gefunden."; return 1; }
  mkdir -p "$output_dir"
  info "Cold-Snapshot Docker-Volume $volume -> $archive_name"
  docker run --rm \
    -v "$volume:/source:ro" \
    -v "$output_dir:/backup" \
    "${TAXTRONIK_ALPINE_BACKUP_IMAGE:-$ALPINE_BACKUP_IMAGE_DEFAULT}" \
    tar -C /source -czf "/backup/$archive_name" .
}

# Konsistenter Cold-Snapshot der nicht-relationalen, zustandsbehafteten Volumes.
# Der kurze Stop ist bewusst: Nur so bleiben SeaweedFS-Versionen/Object-Lock-
# Metadaten und Redis-AOF zusammen mit dem n8n-Volume auf einem definierten
# Zeitpunkt. Die DB-Dumps entstehen separat transaktionskonsistent via pg_dump.
run_cold_volume_snapshots() {
  local dest="$1" seaweed_volume redis_volume n8n_volume traefik_volume=""
  local snapshot_rc=0 restart_rc=0 method
  seaweed_volume="$(container_named_volume taxtronik-seaweedfs /data)"
  redis_volume="$(container_named_volume taxtronik-redis /data)"
  n8n_volume="$(container_named_volume taxtronik-n8n /home/node/.n8n)"
  method="$(deployment_method)" || return 1
  if [[ "$method" == "traefik" ]]; then
    traefik_volume="$(container_named_volume taxtronik-traefik /letsencrypt)"
  fi
  if [[ -z "$seaweed_volume" || -z "$redis_volume" || -z "$n8n_volume" ]]; then
    warn "Full-Backup kann benoetigte Volumes nicht aufloesen (SeaweedFS/Redis/n8n)."
    restart_backup_infra || true
    return 1
  fi
  if [[ "$method" == "traefik" && -z "$traefik_volume" ]]; then
    warn "Full-Backup kann das Traefik-ACME-Volume nicht aufloesen."
    restart_backup_infra || true
    return 1
  fi

  info "SeaweedFS/Redis fuer konsistenten Volume-Snapshot stoppen (Schreibdienste sind bereits quiesziert)"
  if ! compose --infra stop seaweedfs redis; then
    restart_backup_infra || true
    return 1
  fi
  if [[ "$method" == "traefik" ]]; then
    info "Traefik fuer konsistenten ACME-Snapshot stoppen"
    compose stop traefik || return 1
  fi

  snapshot_named_volume "$seaweed_volume" "$dest" seaweedfs-data.tar.gz || snapshot_rc=$?
  snapshot_named_volume "$redis_volume" "$dest" redis-data.tar.gz || snapshot_rc=$?
  snapshot_named_volume "$n8n_volume" "$dest" n8n-data.tar.gz || snapshot_rc=$?
  if [[ "$method" == "traefik" ]]; then
    snapshot_named_volume "$traefik_volume" "$dest" traefik-acme.tar.gz || snapshot_rc=$?
  fi

  restart_backup_infra || restart_rc=$?
  if [[ $restart_rc -ne 0 ]]; then
    warn "Dienste konnten nach dem Cold-Snapshot nicht vollstaendig gestartet werden. Sofort manuell pruefen."
    return 1
  fi
  if [[ $snapshot_rc -ne 0 ]]; then
    warn "Mindestens ein Volume-Snapshot ist fehlgeschlagen; Dienste wurden wieder gestartet."
    return 1
  fi
}

restart_backup_infra() {
  info "SeaweedFS/Redis nach Cold-Snapshot wieder starten"
  compose --infra up -d --wait redis seaweedfs
}

# Ein Startversuch des Wiederanlaufs. $1: Name, $2: Befehl zum Nachholen,
# danach der Aufruf. Subshell, weil Compose-Schutz und Writer-Sperre mit `die`
# enden: Die uebrigen Dienste sollen trotzdem starten. `infra` und `offen`
# gehoeren restart_after_full_backup (dynamisch sichtbar); ohne Redis und
# SeaweedFS startet nichts.
full_backup_dienst_starten() {
  local name="$1" befehl="$2"
  shift 2
  if (( ! infra )); then
    offen+=("$name (nicht versucht): danach $befehl")
    return 1
  fi
  if ( "$@" ); then return 0; fi
  offen+=("$name: Ursache beheben (Meldung oben), dann $befehl")
  return 1
}

# Jeder Dienst wird fuer sich gestartet: Frueher blieb die Konsole aus, sobald
# tcms-api oder fibu-api nicht gesund wurde. rc 1, wenn etwas offen bleibt.
restart_after_full_backup() {
  local infra=1 eintrag fibu_start="./taxtronik compose --profile fibu up -d --no-deps --force-recreate"
  local -a offen=()
  info "Infra und Anwendungen nach Full-Backup wieder starten"
  full_backup_dienst_starten "Redis und SeaweedFS" \
    "./taxtronik --infra up -d --wait redis seaweedfs" restart_backup_infra || infra=0
  if [[ "$(tcms_deployment_mode)" == "managed" ]]; then
    full_backup_dienst_starten "tcms-api" "$TCMS_API_START --force-recreate" tcms_restart_api || true
  fi
  if fibu_managed; then
    full_backup_dienst_starten "fibu-api" "$fibu_start fibu-api" fibu_restart_api || true
    full_backup_dienst_starten "fibu-worker" "$fibu_start fibu-worker" fibu_restart_worker || true
  fi
  if full_backup_dienst_starten "Konsole (app, worker, n8n)" "./taxtronik up -d" start_apps; then
    full_backup_dienst_starten "Konsole gestartet, aber /api/health meldet nicht ok" "./taxtronik doctor" smoke_health || true
  fi
  (( ${#offen[@]} > 0 )) || return 0
  warn "Nach dem Full-Backup laeuft nicht alles wieder:"
  for eintrag in "${offen[@]}"; do warn "  $eintrag"; done
  return 1
}

# Raeumt nach einem Abbruch auf (notfall_traps, $1: Exit-Code). Wie weit die
# Sicherung war, steht in den exportierten Variablen _FULL_BACKUP_STAGING und
# _FULL_BACKUP_SERVICES_QUIESCED.
full_backup_exit_cleanup() {
  local original_rc="${1:-1}"
  shield_exit_cleanup
  if [[ "${_FULL_BACKUP_SERVICES_QUIESCED:-0}" == "1" ]]; then
    restart_after_full_backup || warn "Notfall-Wiederanlauf nach abgebrochenem Full-Backup unvollstaendig (naechste Schritte oben)."
  fi
  if [[ -n "${_FULL_BACKUP_STAGING:-}" && -d "$_FULL_BACKUP_STAGING" ]]; then
    remove_full_backup_staging "$_FULL_BACKUP_STAGING" || warn "Plaintext-Staging konnte nicht entfernt werden: $_FULL_BACKUP_STAGING"
  fi
  exit "$original_rc"
}

# Loescht ein geprueftes .staging-Verzeichnis. Fruehere Exporte schrieb der
# Container als root; ohne root loescht sie der Betreiber ueber einen
# Hilfscontainer ohne Netz, der nur das Verzeichnis dieser Sicherung sieht.
full_backup_staging_loeschen() {
  local staging="$1"
  if rm -rf -- "$staging" 2>/dev/null; then return 0; fi
  info "Klartext-Staging laesst sich nicht direkt loeschen (Dateien eines anderen Benutzers?); zweiter Versuch ueber einen Hilfscontainer: $staging"
  docker run --rm --network none --read-only --user 0:0 --cap-drop ALL --cap-add DAC_OVERRIDE \
    --security-opt no-new-privileges:true --entrypoint rm -v "$(dirname -- "$staging"):/sicherung" \
    "${TAXTRONIK_ALPINE_BACKUP_IMAGE:-$ALPINE_BACKUP_IMAGE_DEFAULT}" -rf -- /sicherung/.staging || true
  [[ ! -e "$staging" ]] || {
    warn "Klartext-Staging mit unverschluesselten Kanzleidateien laesst sich nicht loeschen; als root entfernen: $staging"
    return 1
  }
}

cleanup_abandoned_full_backup_staging() {
  local full_root candidate
  full_root="$(resolve_backup_host_dir)/full"
  [[ -d "$full_root" ]] || return 0
  while IFS= read -r candidate; do
    [[ "$candidate" == "$full_root"/*/.staging ]] || die "Unsicheres Staging-Cleanup verweigert: $candidate"
    warn "Verwaistes Plaintext-Staging eines abgebrochenen Full-Backups entfernen: $candidate"
    full_backup_staging_loeschen "$candidate" || die "Kein Full-Backup, solange das verwaiste Klartext-Staging liegt."
  done < <(find "$full_root" -mindepth 2 -maxdepth 2 -type d -name .staging -print)
}

named_volume_size_kib() {
  local volume="$1"
  docker run --rm -v "$volume:/source:ro" \
    "${TAXTRONIK_ALPINE_BACKUP_IMAGE:-$ALPINE_BACKUP_IMAGE_DEFAULT}" \
    du -sk /source 2>/dev/null | awk 'NR==1 { print $1 }'
}

full_backup_capacity_preflight() {
  local host_dir="$1" seaweed_volume redis_volume n8n_volume seaweed_kib redis_kib n8n_kib db_kib available_kib required_kib
  seaweed_volume="$(container_named_volume taxtronik-seaweedfs /data)"
  redis_volume="$(container_named_volume taxtronik-redis /data)"
  n8n_volume="$(container_named_volume taxtronik-n8n /home/node/.n8n)"
  [[ -n "$seaweed_volume" && -n "$redis_volume" && -n "$n8n_volume" ]] || \
    die "Kapazitaets-Preflight kann Docker-Volumes nicht aufloesen."
  seaweed_kib="$(named_volume_size_kib "$seaweed_volume")"
  redis_kib="$(named_volume_size_kib "$redis_volume")"
  n8n_kib="$(named_volume_size_kib "$n8n_volume")"
  db_kib="$(docker exec taxtronik-postgres psql -U taxtronik -d taxtronik -tAc \
    "SELECT CEIL((pg_database_size('taxtronik') + pg_database_size('n8n')) / 1024.0)::bigint" | tr -d '[:space:]')"
  available_kib="$(df -Pk "$host_dir" | awk 'NR==2 { print $4 }')"
  [[ "$seaweed_kib" =~ ^[0-9]+$ && "$redis_kib" =~ ^[0-9]+$ && "$n8n_kib" =~ ^[0-9]+$ && \
     "$db_kib" =~ ^[0-9]+$ && "$available_kib" =~ ^[0-9]+$ ]] || \
    die "Kapazitaets-Preflight konnte Groessen/freien Platz nicht belastbar ermitteln."
  # Peak: Byte-Export + Raw-Volume-Tars + parallel entstehendes age-Archiv.
  # Konservativ ohne Kompressionsgewinn, plus 1 GiB Arbeitsreserve.
  required_kib=$(( seaweed_kib * 5 + (redis_kib + n8n_kib + db_kib) * 3 + 1048576 ))
  (( available_kib >= required_kib )) || \
    die "Zu wenig freier Platz fuer Full-Backup: benoetigt konservativ ${required_kib} KiB, frei ${available_kib} KiB. BACKUP_HOST_DIR auf separates Backup-Dateisystem legen."
  info "Full-Backup-Kapazitaets-Preflight OK (frei ${available_kib} KiB, konservativer Bedarf ${required_kib} KiB)."
}

# FP-L1-N02: Nennt der Stempel einen Dump ohne jede Tabelle, zaehlt er auf diesem
# Host nicht als Beleg, weil der Dump daneben liegt. Im Archiv fehlte der Dump:
# Ein neuer Host verlangte dann einen Restore, fuer den es keinen gibt.
# Rueckgabe 0 nur, wenn die laufende Datenbank ohne Schema ist und kein Dump
# etwas anderes belegt; in jedem Zweifel bleibt der Stempel im Archiv.
full_backup_fibu_stempel_widerlegt() {
  local rc=0
  fibu_managed || return 1
  [[ "$(fibu_schema_vorhanden 2>/dev/null || true)" == "f" ]] || return 1
  fibu_sicherungsbeleg >/dev/null || rc=$?
  (( rc == 1 ))
}

encrypt_full_backup_payload() {
  local payload="$1" dest="$2" recipient="${BACKUP_AGE_RECIPIENT:-}" root_files=(.env)
  require_cmd age
  [[ -n "$recipient" ]] || die "BACKUP_AGE_RECIPIENT fehlt. Full-Backup darf Konfiguration/Schluessel nur age-verschluesselt sichern."
  [[ -f "$STATE" ]] && root_files+=(.taxtronik.state)
  # Laufende Rotation des TCMS-Code-Schluessels (7 Tage, nur Kennungen und
  # Zeitpunkte): Mit der .env gehoert sie zum Recovery Point, sonst ist der
  # Startzeitpunkt nach einer Wiederherstellung unbekannt.
  [[ -f "$TCMS_CODE_KEY_ROTATION_STATE" ]] && root_files+=(.taxtronik.tcms-code-key-rotation)
  # Unterbrochene Token- oder Schluesselrotation: Die .env nennt dann alt und
  # neu, und nur mit diesem Zustand laesst sie sich fortsetzen.
  [[ -f "$TCMS_ROTATION_STATE" ]] && root_files+=(.taxtronik.tcms-rotation)
  # Beleg frueherer TCMS-Daten: Ohne ihn hielte deploy die leere Datenbank eines
  # neuen Hosts fuer den ersten Start (tcms_assert_erster_start).
  if [[ ! -f "$TCMS_BACKUP_STAMP" ]]; then full_backup_tcms_stempel_aus_dump "$payload"
  elif ! full_backup_tcms_stempel_widerlegt; then root_files+=(.taxtronik.tcms-backup-stamp); fi
  # fibu (ADR 0016): Material mit Siegel-Schluesselring. Ohne ihn sind die
  # Tagessiegel einer wiederhergestellten fibu-Datenbank nicht pruefbar.
  [[ "$FIBU_SECRETS_DIR" == "$ROOT"/* && -d "$FIBU_SECRETS_DIR" && ! -L "$FIBU_SECRETS_DIR" ]] && \
    root_files+=("${FIBU_SECRETS_DIR#"$ROOT"/}")
  [[ -f "$FIBU_ROTATION_STATE" ]] && root_files+=(.taxtronik.fibu-rotation)
  # Beleg frueherer fibu-Daten (FP-L1-N02): Mit ihm haelt ein neuer Host die
  # noch leere fibu-Datenbank nicht fuer den ersten Start (fibu_sicherungsbeleg).
  # Lief hier nie eine fibu-Sicherung, belegt der Dump der Nutzlast dasselbe; der
  # Stempel entsteht dann nur im Archiv, am Host warnt doctor weiter. Dort haelt
  # fibu_full_backup_belegen fest, dass es Daten gab.
  if [[ ! -f "$FIBU_BACKUP_STAMP" ]]; then
    local dump
    for dump in "$payload"/database/fibu-db-*.dump; do
      [[ ! -f "$dump" ]] || FIBU_BACKUP_STAMP="$payload/.taxtronik.fibu-backup-stamp" fibu_backup_stamp_write "$dump" || \
        die "fibu-Sicherungsstempel konnte nicht in das Full-Backup geschrieben werden."
    done
  elif full_backup_fibu_stempel_widerlegt; then
    info "Der fibu-Sicherungsstempel nennt einen Dump ohne Tabellen, und die fibu-Datenbank ist leer; er kommt nicht ins Full-Backup."
  else
    root_files+=(.taxtronik.fibu-backup-stamp)
  fi
  info "Gesamtes Full-Backup inklusive Recovery-Konfiguration age-verschluesseln"
  tar -cf - -C "$payload" . -C "$ROOT" "${root_files[@]}" | \
    age --recipient "$recipient" --output "$dest/full-backup.tar.age"
  chmod 0600 "$dest/full-backup.tar.age" 2>/dev/null || true
  fibu_full_backup_belegen "$payload" "$dest"
}

remove_full_backup_staging() {
  local staging="$1" expected_parent
  expected_parent="$(resolve_backup_host_dir)/full/"
  case "$staging" in
    "$expected_parent"*/.staging) full_backup_staging_loeschen "$staging" ;;
    *) die "Unsicheres Staging-Cleanup verweigert: $staging" ;;
  esac
}

seal_full_backup() {
  local dest="$1" private_key="${BACKUP_MANIFEST_PRIVATE_KEY_FILE:-}" public_key="${BACKUP_MANIFEST_PUBLIC_KEY_FILE:-}"
  [[ -n "$private_key" && -f "$private_key" ]] || \
    die "BACKUP_MANIFEST_PRIVATE_KEY_FILE fehlt/ist unlesbar. Schluessel: node scripts/backup/manifest.mjs generate-key --out-dir <offline-pfad>"
  [[ -n "$public_key" && -f "$public_key" ]] || \
    die "BACKUP_MANIFEST_PUBLIC_KEY_FILE fehlt/ist unlesbar (Kopie getrennt/offline aufbewahren)."
  node "$ROOT/scripts/backup/manifest.mjs" create \
    --root "$dest" \
    --private-key "$private_key" \
    --version "$(image_tag)" \
    --commit "$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
  node "$ROOT/scripts/backup/manifest.mjs" verify \
    --root "$dest" \
    --public-key "$public_key"
}

offsite_backup_configured() {
  [[ -n "${BACKUP_OFFSITE_ENDPOINT:-}" && -n "${BACKUP_OFFSITE_BUCKET:-}" && \
     -n "${BACKUP_OFFSITE_ACCESS_KEY:-}" && -n "${BACKUP_OFFSITE_SECRET_KEY:-}" ]]
}

upload_full_backup_offsite() {
  local dest="$1" endpoint="${BACKUP_OFFSITE_ENDPOINT:-}" bucket="${BACKUP_OFFSITE_BUCKET:-}" prefix min_days inhalt
  local receipt="$1.offsite-receipt.txt"
  offsite_backup_configured || die "Offsite-Backup nicht vollstaendig konfiguriert (ENDPOINT/BUCKET/ACCESS_KEY/SECRET_KEY)."
  [[ "$endpoint" == https://* ]] || die "BACKUP_OFFSITE_ENDPOINT muss HTTPS verwenden."
  [[ "$endpoint" != "${S3_ENDPOINT:-}" && "$endpoint" != *"seaweedfs"* ]] || \
    die "Offsite-Ziel darf nicht der lokale TaxTronik-Object-Store sein."
  min_days="${BACKUP_OFFSITE_MIN_RETENTION_DAYS:-90}"
  [[ "$min_days" =~ ^[1-9][0-9]*$ ]] || die "BACKUP_OFFSITE_MIN_RETENTION_DAYS muss eine positive Ganzzahl sein."
  prefix="${BACKUP_OFFSITE_PREFIX:-taxtronik/full}/$(basename "$dest")"
  info "Signiertes Full-Backup in immutable Offsite-Bucket hochladen: s3://$bucket/$prefix"

  # Erst auffangen: Ein Receipt aus einem frueheren Upload nennt die VersionIds
  # fuer die Wiederherstellung und bleibt, wenn eine Wiederholung scheitert.
  inhalt="$(
    BACKUP_OFFSITE_ENDPOINT="$endpoint" \
    BACKUP_OFFSITE_BUCKET="$bucket" \
    BACKUP_OFFSITE_PREFIX="$prefix" \
    BACKUP_OFFSITE_MIN_RETENTION_DAYS="$min_days" \
    BACKUP_OFFSITE_ACCESS_KEY="$BACKUP_OFFSITE_ACCESS_KEY" \
    BACKUP_OFFSITE_SECRET_KEY="$BACKUP_OFFSITE_SECRET_KEY" \
    BACKUP_OFFSITE_REGION="${BACKUP_OFFSITE_REGION:-eu-central-1}" \
    docker run --rm \
      -e BACKUP_OFFSITE_ENDPOINT \
      -e BACKUP_OFFSITE_BUCKET \
      -e BACKUP_OFFSITE_PREFIX \
      -e BACKUP_OFFSITE_MIN_RETENTION_DAYS \
      -e BACKUP_OFFSITE_ACCESS_KEY \
      -e BACKUP_OFFSITE_SECRET_KEY \
      -e BACKUP_OFFSITE_REGION \
      -v "$dest:/backup:ro" \
      --entrypoint /bin/sh \
      "${TAXTRONIK_AWS_CLI_IMAGE:-$AWS_CLI_IMAGE_DEFAULT}" -ec '
        export AWS_ACCESS_KEY_ID="$BACKUP_OFFSITE_ACCESS_KEY"
        export AWS_SECRET_ACCESS_KEY="$BACKUP_OFFSITE_SECRET_KEY"
        export AWS_DEFAULT_REGION="$BACKUP_OFFSITE_REGION"
        aws_offsite() { aws --endpoint-url "$BACKUP_OFFSITE_ENDPOINT" "$@"; }
        MODE="$(aws_offsite s3api get-object-lock-configuration --bucket "$BACKUP_OFFSITE_BUCKET" --query ObjectLockConfiguration.Rule.DefaultRetention.Mode --output text)"
        DAYS="$(aws_offsite s3api get-object-lock-configuration --bucket "$BACKUP_OFFSITE_BUCKET" --query ObjectLockConfiguration.Rule.DefaultRetention.Days --output text)"
        YEARS="$(aws_offsite s3api get-object-lock-configuration --bucket "$BACKUP_OFFSITE_BUCKET" --query ObjectLockConfiguration.Rule.DefaultRetention.Years --output text)"
        VERSIONING="$(aws_offsite s3api get-bucket-versioning --bucket "$BACKUP_OFFSITE_BUCKET" --query Status --output text)"
        test "$VERSIONING" = Enabled
        test "$MODE" = COMPLIANCE
        EFFECTIVE_DAYS=0
        case "$DAYS" in None|"") : ;; *) EFFECTIVE_DAYS="$DAYS" ;; esac
        case "$YEARS" in None|"") : ;; *) EFFECTIVE_DAYS=$((YEARS * 365)) ;; esac
        test "$EFFECTIVE_DAYS" -ge "$BACKUP_OFFSITE_MIN_RETENTION_DAYS"

        for FILE in full-backup.tar.age manifest.json manifest.json.sig; do
          test -f "/backup/$FILE"
          aws_offsite s3 cp "/backup/$FILE" "s3://$BACKUP_OFFSITE_BUCKET/$BACKUP_OFFSITE_PREFIX/$FILE" --only-show-errors
          HEAD="$(aws_offsite s3api head-object --bucket "$BACKUP_OFFSITE_BUCKET" \
            --key "$BACKUP_OFFSITE_PREFIX/$FILE" \
            --query "[ContentLength,ObjectLockMode,ObjectLockRetainUntilDate,VersionId,ETag]" --output text)"
          set -- $HEAD
          test "$1" = "$(wc -c < "/backup/$FILE" | tr -d " ")"
          test "$2" = COMPLIANCE
          test "$3" != None && test -n "$3"
          test "$4" != None && test -n "$4"
          printf "%s\t%s\t%s\t%s\t%s\n" "$FILE" "$1" "$3" "$4" "$5"
        done
      '
  )" || die "Offsite-Upload fehlgeschlagen (Meldung oben). Ein Receipt aus einem frueheren Upload bleibt unveraendert."
  [[ "$inhalt" =~ ^[^$'\n']+$'\n'[^$'\n']+$'\n'[^$'\n']+$ ]] || die "Offsite-Receipt unvollstaendig."
  datei_ersetzen "$receipt" "$inhalt"$'\n' || die "Alle 3 Artefakte sind hochgeladen, aber der Receipt $receipt ist nicht schreibbar. Den Upload nach der Korrektur wiederholen."
  info "Offsite-Upload fuer alle 3 Artefakte mit VersionId, Groesse und COMPLIANCE-Retention verifiziert (Receipt: $receipt)."
}

wait_seaweedfs_healthy() {
  info "Warten bis SeaweedFS healthy ist"
  local deadline=$(( $(date +%s) + 120 )) s
  while :; do
    [[ $(date +%s) -ge $deadline ]] && die "SeaweedFS nach 120 s nicht healthy."
    s="$(docker inspect --format '{{.State.Health.Status}}' taxtronik-seaweedfs 2>/dev/null || true)"
    [[ "$s" == "healthy" ]] && { info "SeaweedFS healthy."; return 0; }
    sleep 2
  done
}

# Exitcode, bei dem ein Neuladen der SeaweedFS-Konfiguration helfen kann:
# Zugangsdaten abgelehnt oder Backup-Bucket fehlt. Jeder andere Fehler (Object
# Store nicht erreichbar, node oder Abhaengigkeiten fehlen) bleibt ungleich 0 und 3.
S3_PREFLIGHT_RELOAD=3

s3_preflight() {
  require_env S3_ENDPOINT S3_ACCESS_KEY S3_SECRET_KEY
  require_cmd node
  # Node loest das AWS-SDK ab dem Arbeitsverzeichnis auf; der Aufruf kann aus
  # jedem Verzeichnis kommen (cron, absoluter Pfad). Das SDK wartet von sich aus
  # unbegrenzt; mit Zeitlimit gilt ein haengender Object Store als nicht erreichbar.
  ( cd "$ROOT" && node --input-type=module ) <<'NODE'
import { ListBucketsCommand, S3Client } from '@aws-sdk/client-s3';

const client = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: process.env.S3_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY,
    secretAccessKey: process.env.S3_SECRET_KEY,
  },
  forcePathStyle: true,
  requestHandler: { connectionTimeout: 5_000, socketTimeout: 10_000 },
});

try {
  const result = await client.send(new ListBucketsCommand({}));
  const backupBucket = process.env.S3_BUCKET_BACKUPS || 'backups';
  const buckets = result.Buckets?.map((bucket) => bucket.Name).filter(Boolean) ?? [];
  if (!buckets.includes(backupBucket)) {
    throw Object.assign(new Error(`Backup-Bucket '${backupBucket}' fehlt`), { name: 'NoSuchBucket' });
  }
} catch (error) {
  const e = error instanceof Error ? error : new Error(String(error));
  console.error(`[s3-preflight] ${e.name}: ${e.message || (e.code ?? 'ohne Meldung')}`);
  const reloadable = ['InvalidAccessKeyId', 'SignatureDoesNotMatch', 'AccessDenied', 'NoSuchBucket'];
  process.exit(reloadable.includes(e.name) ? 3 : 1);
}
NODE
}

reload_seaweedfs_credentials_from_env() {
  info "SeaweedFS-S3-Konfiguration aus .env neu laden"
  render_s3_config
  compose --infra up -d --force-recreate seaweedfs
  wait_seaweedfs_healthy
  docker rm -f taxtronik-seaweedfs-init >/dev/null 2>&1 || true
  compose --infra up -d seaweedfs-init
  local code
  code="$(docker wait taxtronik-seaweedfs-init 2>/dev/null || echo 1)"
  if [[ "$code" != "0" ]]; then
    compose --infra logs seaweedfs-init --tail 80 || true
    die "SeaweedFS-Bucket-Init fehlgeschlagen (Exit $code)."
  fi
}

ensure_s3_ready_for_backup() {
  local rc=0
  info "S3-Preflight (SeaweedFS Credentials/Buckets)"
  s3_preflight || rc=$?
  (( rc != 0 )) || return 0
  (( rc == S3_PREFLIGHT_RELOAD )) || \
    die "S3-Preflight fehlgeschlagen (Exit $rc, Meldung oben): Object Store nicht erreichbar oder Host-Werkzeuge unvollstaendig. SeaweedFS bleibt unveraendert."
  warn "S3 lehnt die Zugangsdaten ab oder der Backup-Bucket fehlt. Vermutlich laeuft SeaweedFS noch mit alter s3.json. Lade Object-Store aus .env neu."
  reload_seaweedfs_credentials_from_env
  s3_preflight || die "S3-Preflight auch nach SeaweedFS-Neuladen fehlgeschlagen. S3_ENDPOINT/S3_ACCESS_KEY/S3_SECRET_KEY pruefen."
}

# Jede Datenbank wird fuer sich gesichert: Scheitert eine Sicherung oder ist der
# Object Store gestoert, entstehen die uebrigen lokalen Dumps trotzdem. Der Lauf
# endet dann mit Fehler. Subshells, weil auch ein `die` nur seinen Teil beendet.
cmd_backup() {
  local fehler=() infra=0
  dienstlauf_sperren 3600
  load_env; preflight_common; assert_production_env
  start_infra_fuer_datenbank || infra=$?
  wait_postgres_healthy
  (( infra != 0 )) || ( wait_seaweedfs_healthy ) || warn "SeaweedFS nicht bereit; die Dumps entstehen trotzdem lokal."
  sync_postgres_roles_from_env
  ( run_backup ) || fehler+=("TaxTronik-Backup fehlgeschlagen.")
  # shellcheck disable=SC2119 # ohne Ziel: Standardverzeichnis
  ( backup_tcms_with_upload ) || fehler+=("TCMS-Backup fehlgeschlagen.")
  # shellcheck disable=SC2119 # ohne Ziel: Standardverzeichnis
  ( backup_fibu_with_upload ) || fehler+=("fibu-Backup fehlgeschlagen.")
  dienstlauf_freigeben
  (( ${#fehler[@]} == 0 )) || \
    die "Backup unvollstaendig (Meldungen oben): ${fehler[*]} Bereits geschriebene Dumps liegen lokal unter $(resolve_backup_host_dir)."
  info "Backup fertig."
}

cmd_backup_files() {
  dienstlauf_sperren 3600
  load_env; preflight_common; assert_production_env
  start_infra
  wait_seaweedfs_healthy
  ensure_s3_ready_for_backup
  run_backup_files
  dienstlauf_freigeben
  info "Kanzleidateien-Backup fertig."
}

cmd_backup_full() {
  dienstlauf_sperren
  load_env; preflight_common; assert_production_env
  require_cmd age
  # Ohne gueltigen TCMS-Stand gibt es keinen gemeinsamen Wiederanlaufpunkt:
  # ablehnen, bevor Dienste stoppen.
  if [[ "$(tcms_deployment_mode)" == "managed" ]]; then tcms_assert_kein_offener_restore "Kein Full-Backup."; fi
  # Ohne gueltigen fibu-Stand gibt es keinen gemeinsamen Wiederanlaufpunkt:
  # ablehnen, bevor Dienste stoppen (FP-L1-N02).
  if fibu_managed; then fibu_assert_kein_offener_restore "Kein Full-Backup."; fi
  start_infra
  wait_postgres_healthy
  wait_seaweedfs_healthy
  sync_postgres_roles_from_env
  compose up -d n8n

  local host_dir dest staging wiederanlauf=0
  host_dir="$(resolve_backup_host_dir)"
  prepare_backup_host_dir
  exec 9>"$host_dir/.full-backup.lock"
  flock -n 9 || die "Ein anderes Full-Backup laeuft bereits."
  cleanup_abandoned_full_backup_staging
  full_backup_capacity_preflight "$host_dir"
  # Eine verlorene, fremde oder unlesbare TCMS-Datenbank bricht hier ab, nicht
  # erst nach dem Stoppen; rc 1 ist der erste Start ohne Daten.
  if [[ "$(tcms_deployment_mode)" == "managed" ]]; then tcms_prepare_db_for_backup "Kein Full-Backup." || true; fi
  # Ebenso fibu (FP-L1-N02).
  if fibu_managed; then fibu_prepare_db_for_backup || true; fi
  dest="$host_dir/full/$(date -u +'%Y%m%dT%H%M%SZ')"
  staging="$dest/.staging"
  export _FULL_BACKUP_STAGING="$staging" _FULL_BACKUP_SERVICES_QUIESCED=0
  mkdir -p "$staging/database" "$staging/object-store-byte-export" "$staging/volumes"
  chmod 0700 "$dest" 2>/dev/null || true
  notfall_traps full_backup_exit_cleanup EXIT HUP INT TERM

  # Ein Full-Backup ist ein zusammengehoeriger Wiederanlaufpunkt. App, Worker
  # und n8n werden VOR DB-Dumps und Object-Export gestoppt, damit keine DB-
  # Referenz zwischen Dump und SeaweedFS-Snapshot neu entsteht/verschwindet.
  info "Schreibdienste fuer konsistenten Full-Backup-Wiederanlaufpunkt quieszieren"
  _FULL_BACKUP_SERVICES_QUIESCED=1
  compose stop app worker n8n || die "Schreibdienste konnten nicht vollstaendig gestoppt werden."
  # TCMS Stufe 2: tcms-api schreibt in die TCMS-Datenbank und gehoert zum selben
  # Wiederanlaufpunkt.
  if [[ "$(tcms_deployment_mode)" == "managed" ]]; then
    compose --profile tcms stop tcms-api || die "tcms-api konnte nicht gestoppt werden."
  fi
  # fibu (ADR 0016): fibu-worker und fibu-api schreiben in die fibu-Datenbank.
  if fibu_managed; then
    compose --profile fibu stop fibu-worker fibu-api || die "fibu-worker/fibu-api konnten nicht gestoppt werden."
  fi
  if ! run_backup "$staging/database"; then
    die "TaxTronik-DB-Dump im Full-Backup fehlgeschlagen."
  fi
  if ! run_backup_n8n "$staging/database"; then
    die "n8n-DB-Dump im Full-Backup fehlgeschlagen."
  fi
  if [[ "$(tcms_deployment_mode)" == "managed" ]] && tcms_prepare_db_for_backup && \
      ! run_backup_tcms "$staging/database"; then
    die "TCMS-DB-Dump im Full-Backup fehlgeschlagen."
  fi
  if fibu_managed && fibu_prepare_db_for_backup && ! run_backup_fibu "$staging/database"; then
    die "fibu-DB-Dump im Full-Backup fehlgeschlagen."
  fi
  if ! run_backup_files "$staging/object-store-byte-export"; then
    die "Object-Store-Byte-Export im Full-Backup fehlgeschlagen."
  fi
  run_cold_volume_snapshots "$staging/volumes" || die "Cold-Volume-Snapshot oder Wiederanlauf fehlgeschlagen."
  encrypt_full_backup_payload "$staging" "$dest"
  remove_full_backup_staging "$staging"
  _FULL_BACKUP_STAGING=""
  seal_full_backup "$dest"
  # Der Wiederanlauf ist versucht: Der Exit-Trap wiederholte ihn sonst und
  # erzeugte die laufende Konsole neu. Die versiegelte Sicherung geht auch dann
  # offsite, wenn ein Dienst fehlt; der Lauf endet am Schluss mit Fehler.
  restart_after_full_backup || wiederanlauf=$?
  _FULL_BACKUP_SERVICES_QUIESCED=0
  trap - EXIT HUP INT TERM
  flock -u 9
  exec 9>&-
  dienstlauf_freigeben

  if offsite_backup_configured; then
    upload_full_backup_offsite "$dest"
  elif [[ "${BACKUP_OFFSITE_REQUIRED:-false}" == "true" ]]; then
    die "Lokales Full-Backup erstellt, aber BACKUP_OFFSITE_REQUIRED=true und kein vollstaendiges Offsite-Ziel konfiguriert: $dest"
  else
    warn "Full-Backup ist lokal versiegelt, aber noch nicht offsite: $dest"
  fi
  (( wiederanlauf == 0 )) || \
    die "Full-Backup ist versiegelt ($dest), aber nicht alle Dienste laufen wieder. Naechste Schritte stehen oben unter \"Nach dem Full-Backup laeuft nicht alles wieder\"."
  info "Vollbackup fertig: DB + n8n-DB (+ TCMS-DB, fibu-DB und fibu-Material) + Byte-Export + Cold-Volumes + Recovery-Konfiguration gemeinsam age-verschluesselt; signiertes SHA-256-Manifest ($dest)."
}

cmd_backup_verify() {
  local dest="${1:-}" public_key="${2:-${BACKUP_MANIFEST_PUBLIC_KEY_FILE:-}}"
  [[ -n "$dest" && -d "$dest" ]] || die "Nutzung: ./taxtronik backup-verify <full-backup-verzeichnis>"
  require_cmd node
  [[ -n "$public_key" ]] || public_key="$(get_env BACKUP_MANIFEST_PUBLIC_KEY_FILE)"
  [[ -n "$public_key" && -f "$public_key" ]] || \
    die "Public Key fehlt. Als 2. Argument oder BACKUP_MANIFEST_PUBLIC_KEY_FILE uebergeben."
  node "$ROOT/scripts/backup/manifest.mjs" verify \
    --root "$dest" \
    --public-key "$public_key"
}

check_full_backup_dumps() {
  local dir="$1" file name kind main=0 n8n=0
  # Ältere Hauptdumps tragen nur Stunde/Minute; aktuelle zusätzlich Sekunden
  # und sechs Hexzeichen. Auch die Endung .sql.gz bezeichnet ein Custom-Archiv.
  local main_name='^taxtronik-[0-9]{8}-([0-9]{4}|[0-9]{6}-[[:xdigit:]]{6})\.(sql\.gz|dump)$'
  local n8n_name='^n8n-db-[0-9]{8}T[0-9]{6}Z\.dump$'
  [[ -d "$dir" && ! -L "$dir" ]] || die "Datenbankverzeichnis mit Haupt- und n8n-Dump fehlt."
  for file in "$dir"/*; do
    name="${file##*/}"
    if [[ "$name" =~ $main_name ]]; then kind=main
    elif [[ "$name" =~ $n8n_name ]]; then kind=n8n
    else continue
    fi
    if [[ ! -f "$file" || -L "$file" ]] || ! cmp -s <(printf 'PGDMP') <(head -c 5 -- "$file"); then
      die "Datei ist kein PostgreSQL-Custom-Dump: $name"
    fi
    if [[ "$kind" == main ]]; then main=1; else n8n=1; fi
  done
  (( main && n8n )) || die "Entschluesseltes Full-Backup braucht einen Hauptdump und einen n8n-Dump."
}

cmd_backup_decrypt() {
  local dest="${1:-}" target="${2:-}" identity="${3:-${BACKUP_AGE_IDENTITY_FILE:-}}" public_key="${4:-${BACKUP_MANIFEST_PUBLIC_KEY_FILE:-}}"
  [[ -n "$dest" && -d "$dest" && -f "$dest/full-backup.tar.age" ]] || \
    die "Nutzung: ./taxtronik backup-decrypt <full-backup-verzeichnis> <leeres-zielverzeichnis>"
  [[ -n "$target" ]] || die "Zielverzeichnis fuer entschluesselte Recovery-Artefakte fehlt."
  require_cmd age
  require_cmd tar
  [[ -n "$identity" ]] || identity="$(get_env BACKUP_AGE_IDENTITY_FILE)"
  [[ -n "$public_key" ]] || public_key="$(get_env BACKUP_MANIFEST_PUBLIC_KEY_FILE)"
  [[ -n "$identity" && -f "$identity" ]] || \
    die "age-Identity fehlt. Als 3. Argument oder BACKUP_AGE_IDENTITY_FILE am isolierten Restore-System uebergeben."
  if [[ -e "$target" && -n "$(find "$target" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]]; then
    die "Restore-Ziel muss leer sein: $target"
  fi
  mkdir -p "$target"
  chmod 0700 "$target" 2>/dev/null || true
  cmd_backup_verify "$dest" "$public_key"
  info "Full-Backup in isoliertes Ziel entschluesseln: $target"
  age --decrypt --identity "$identity" "$dest/full-backup.tar.age" | \
    tar --extract --file - --directory "$target" --no-same-owner --no-same-permissions
  check_full_backup_dumps "$target/database"
  [[ -f "$target/volumes/seaweedfs-data.tar.gz" && \
     -f "$target/volumes/redis-data.tar.gz" && -f "$target/volumes/n8n-data.tar.gz" && \
     -f "$target/.env" ]] || die "Entschluesseltes Full-Backup ist unvollstaendig."
  tar -tzf "$target/volumes/seaweedfs-data.tar.gz" >/dev/null
  tar -tzf "$target/volumes/redis-data.tar.gz" >/dev/null
  tar -tzf "$target/volumes/n8n-data.tar.gz" >/dev/null
  if [[ -f "$target/volumes/traefik-acme.tar.gz" ]]; then
    tar -tzf "$target/volumes/traefik-acme.tar.gz" >/dev/null
  fi
  info "Entschluesselung + Archiv-Strukturpruefung erfolgreich. Restore ausschliesslich nach DR-Runbook auf isoliertem Ziel fortsetzen."
}

cmd_backup_offsite() {
  local dest="${1:-}"
  [[ -n "$dest" && -d "$dest" ]] || die "Nutzung: ./taxtronik backup-offsite <full-backup-verzeichnis>"
  # Mit "/" am Ende laege der Receipt im signierten Verzeichnis, dessen Inventar
  # dann nicht mehr stimmt; docker braucht zudem einen absoluten Pfad.
  dest="$(CDPATH='' cd -- "$dest" && pwd -P)" || die "Backup-Verzeichnis nicht lesbar: $1"
  load_env
  cmd_backup_verify "$dest"
  upload_full_backup_offsite "$dest"
}
