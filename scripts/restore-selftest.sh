#!/usr/bin/env bash
# =============================================================================
# Automatisierter Backup→Restore-Roundtrip-Selbsttest.
#
# Fährt den ECHTEN Code-Pfad: runner.ts (--out-file) erzeugt einen pg_dump,
# restore.ts (--file) spielt ihn via pg_restore in eine frische Ziel-DB ein.
# Anschließend drei Integritäts-Assertions:
#   A) Zeilenzahl-Vergleich Quelle↔Ziel für die wichtigsten Tabellen
#   B) App-Rolle + sicherheitskritische Grants/REVOKEs sind wiederhergestellt,
#      die kanonische Rolleneinstellung (lock_timeout) wirkt in der Ziel-DB
#   C) verify:chain auf der wiederhergestellten DB (Audit-Hash-Chain intakt?)
#
# Läuft eigenständig — KEINE Prod-.env nötig. Quelle = $DATABASE_URL, das Ziel
# erhält auf derselben Instanz einen zufälligen Namen pro Lauf.
#
# Lokal:   DATABASE_URL=postgresql://… DATABASE_APP_URL=postgresql://… \
#            bash scripts/restore-selftest.sh
# Betrieb: ./taxtronik werkzeug restore-selftest (im Worker-Image, ADR 0018).
# In CI:   eigener Job `restore` (siehe .forgejo/workflows/ci.yml).
# =============================================================================

# Das Skript nutzt pipefail und [[ … ]]. Wird es per `sh …` aufgerufen (auf
# Debian/Ubuntu ist sh = dash), scheitert sonst schon `set -o pipefail`. Daher
# unter einer Nicht-bash-Shell sofort mit bash neu starten. Das Worker-Image hat
# keine bash; dessen sh (BusyBox ash) kann beides, aber keine Arrays, kein
# (( … )) und kein BASH_SOURCE.
if [ -z "${BASH_VERSION:-}" ] && command -v bash >/dev/null 2>&1; then exec bash "$0" "$@"; fi

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

die() { echo "FEHLER: $*" >&2; exit 1; }
info() { printf '\n[selftest] %s\n' "$*"; }

require_cmd() { command -v "$1" >/dev/null 2>&1 || die "Command '$1' nicht gefunden."; }
require_cmd psql
require_cmd node

# werkzeug <Bundle im Worker-Image> <Quelle unter apps/web> [Argumente …]
# Ohne pnpm (Worker-Image) läuft das Bundle, sonst die Quelle. Dort lädt
# --env-file-if-exists lokal ../../.env (wie das backup:run-Script); in CI kommen
# die Werte aus dem Job. DATABASE_URL gibt jeder Aufruf selbst vor.
werkzeug() {
  local bundle="$1" quelle="$2"; shift 2
  if command -v pnpm >/dev/null 2>&1; then
    ( cd "$ROOT/apps/web" && pnpm exec tsx --env-file-if-exists=../../.env "$quelle" "$@" )
  else
    node "$ROOT/apps/worker/dist/werkzeug/$bundle.js" "$@"
  fi
}

[[ -n "${DATABASE_URL:-}" ]] || die "DATABASE_URL nicht gesetzt (Quelle des Selbsttests)."
[[ -n "${DATABASE_APP_URL:-}" ]] || die "DATABASE_APP_URL nicht gesetzt (App-Rollen-Pruefung des Selbsttests)."

SRC_URL="$DATABASE_URL"
TARGET_DB="taxtronik_restore_$(node -p 'require("node:crypto").randomBytes(12).toString("hex")')"
TARGET_CREATED=0
EXPECTED_HEAD=""
if [[ $# != 0 ]]; then
  [[ $# == 2 && $1 == --expect-audit-head ]] || die "Erwartet: [--expect-audit-head Tenant-UUID:SHA256]"
  # Das Muster steht in einer Variablen: BusyBox ash liest Klammern sonst als Syntax.
  kettenspitze='^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{64}$'
  [[ $2 =~ $kettenspitze ]] || die "Ungültige Referenz für Audit-Kettenspitze."
  EXPECTED_HEAD="$2"
fi

# -----------------------------------------------------------------------------
# DATABASE_URL zerlegen. Prisma-URLs tragen Query-Parameter (?schema=…), die
# libpq NICHT kennt — psql bricht damit ab: `invalid URI query parameter:
# "schema"`. psql bekommt deshalb NIE die URI, sondern (symmetrisch zu
# buildPgConnArgs in runner.ts/restore.ts, P-2) die Einzelteile via
# -h/-p/-U/-d plus PGPASSWORD/PGSSLMODE — so landet das Passwort auch nicht
# in den Prozess-Args (/proc/<pid>/cmdline). Die VOLLE URL (inkl. ?schema=)
# behalten nur die Prisma-Aufrufe (restore.ts, verify:chain).
# -----------------------------------------------------------------------------
url_part() {
  node -e '
    const u = new URL(process.env[process.argv[1]]);
    const part = {
      host: u.hostname,
      port: u.port || "5432",
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      dbname: decodeURIComponent(u.pathname.slice(1)),
      sslmode: u.searchParams.get("sslmode") || "",
    }[process.argv[2]];
    if (part === undefined) { console.error("url_part: unbekannter Teil"); process.exit(1); }
    process.stdout.write(part);
  ' "$1" "$2"
}

PG_HOST="$(url_part DATABASE_URL host)"
PG_PORT="$(url_part DATABASE_URL port)"
PG_USER="$(url_part DATABASE_URL user)"
SRC_DBNAME="$(url_part DATABASE_URL dbname)"
# Getrennt zuweisen + exportieren: `export VAR=$(cmd)` würde unter set -e einen
# Fehler von cmd verschlucken (Exit-Status des export zählt).
PG_PASSWORD="$(url_part DATABASE_URL password)"
export PGPASSWORD="$PG_PASSWORD"
PG_SSLMODE="$(url_part DATABASE_URL sslmode)"
if [[ -n "$PG_SSLMODE" ]]; then export PGSSLMODE="$PG_SSLMODE"; fi

APP_PG_HOST="$(url_part DATABASE_APP_URL host)"
APP_PG_PORT="$(url_part DATABASE_APP_URL port)"
APP_PG_USER="$(url_part DATABASE_APP_URL user)"
APP_PG_PASSWORD="$(url_part DATABASE_APP_URL password)"
APP_PG_SSLMODE="$(url_part DATABASE_APP_URL sslmode)"
[[ "$APP_PG_USER" == "taxtronik_app" ]] || die "DATABASE_APP_URL muss fuer den Selftest die Rolle taxtronik_app verwenden."

[[ "$SRC_DBNAME" != "$TARGET_DB" ]] || die "Quelle ist bereits '$TARGET_DB' — Abbruch (würde Quelle zerstören)."

# Ziel-URL für die Prisma-Seite: gleiche Verbindung + Query, DB-Name TARGET_DB.
SRC_BASE="${SRC_URL%%\?*}"        # alles vor dem ersten '?'
SRC_QUERY=""
case "$SRC_URL" in *\?*) SRC_QUERY="?${SRC_URL#*\?}" ;; esac
TARGET_URL="${SRC_BASE%/*}/${TARGET_DB}${SRC_QUERY}"

# psql gegen eine benannte DB derselben Verbindung (Teile s. o.).
psql_db() {
  local db="$1"; shift
  psql -X -h "$PG_HOST" -p "$PG_PORT" -U "$PG_USER" -d "$db" -v ON_ERROR_STOP=1 "$@"
}

psql_app_db() {
  local db="$1"; shift
  if [[ -n "$APP_PG_SSLMODE" ]]; then
    PGPASSWORD="$APP_PG_PASSWORD" PGSSLMODE="$APP_PG_SSLMODE" \
      psql -X -h "$APP_PG_HOST" -p "$APP_PG_PORT" -U "$APP_PG_USER" -d "$db" -v ON_ERROR_STOP=1 "$@"
  else
    PGPASSWORD="$APP_PG_PASSWORD" \
      psql -X -h "$APP_PG_HOST" -p "$APP_PG_PORT" -U "$APP_PG_USER" -d "$db" -v ON_ERROR_STOP=1 "$@"
  fi
}

TMP="$(mktemp -d)"
DUMP_FILE="$TMP/selftest.dump"

# -----------------------------------------------------------------------------
# Aufräumen (auch bei Fehler): Temp-Verzeichnis + Ziel-DB droppen.
# -----------------------------------------------------------------------------
cleanup() {
  local rc=$?
  rm -rf "$TMP" 2>/dev/null || true
  if [[ $TARGET_CREATED == 1 ]]; then
    psql_db postgres -q -c "DROP DATABASE $TARGET_DB WITH (FORCE)" || rc=1
  fi
  exit "$rc"
}
trap cleanup EXIT

# Hilfsfunktion: count(*) einer Tabelle in einer benannten DB.
count_rows() {
  local db="$1" table="$2"
  psql_db "$db" -tA -c "SELECT count(*) FROM \"$table\""
}

# -----------------------------------------------------------------------------
# 1./2. Ziel-DB frisch anlegen. Rollen sind cluster-global → schon vorhanden.
# -----------------------------------------------------------------------------
# Sie enthaelt gleich alle Daten: Hinein kommt nur die App-Rolle fuer Assertion B, keine
# andere Rolle. template0, weil eine Sitzung an template1 das Anlegen verhinderte.
info "Ziel-DB '$TARGET_DB' neu anlegen…"
psql_db postgres -q -v VERBOSITY=verbose \
  -c "CREATE DATABASE $TARGET_DB TEMPLATE template0 ALLOW_CONNECTIONS false"
TARGET_CREATED=1
psql_db postgres -q -c "REVOKE ALL ON DATABASE $TARGET_DB FROM PUBLIC" \
  -c "GRANT CONNECT ON DATABASE $TARGET_DB TO taxtronik_app" \
  -c "ALTER DATABASE $TARGET_DB ALLOW_CONNECTIONS true"

# -----------------------------------------------------------------------------
# 3. Dump der Quelle erzeugen (echter runner-Code, lokaler Datei-Sink).
# -----------------------------------------------------------------------------
info "Dump der Quelle erzeugen (runner.ts --out-file)…"
werkzeug sicherung scripts/sicherung.ts backup --out-file "$DUMP_FILE"
[[ -s "$DUMP_FILE" ]] || die "Dump-Datei wurde nicht erzeugt oder ist leer."

# -----------------------------------------------------------------------------
# 4. Restore in die Ziel-DB (echter restore-Code, lokale Datei-Quelle).
#    Die CLI prüft die frisch erstellte Datenbank zusätzlich auf Fremdobjekte.
#    Harmlose pg_restore-Notices (DROP … IF EXISTS auf nicht existente Objekte)
#    sind in eine frische DB NORMAL und kein Fehler — --single-transaction +
#    --exit-on-error behandeln nur echte Fehler.
# -----------------------------------------------------------------------------
info "Restore in '$TARGET_DB' (restore.ts --file)…"
# Ab hier arbeiten die Prisma-Werkzeuge nur noch mit der Ziel-DB.
export DATABASE_URL="$TARGET_URL" RESTORE_TARGET_URL="$TARGET_URL"
werkzeug sicherung scripts/sicherung.ts restore --file "$DUMP_FILE" \
  --target-url env:RESTORE_TARGET_URL

# -----------------------------------------------------------------------------
# 5. Assertion A — Zeilenzahl-Vergleich für die wichtigsten Tabellen.
# -----------------------------------------------------------------------------
info "Assertion A: Zeilenzahlen Quelle ↔ Ziel vergleichen…"
TABLES="tenant audit_log client document invoice"
ASSERT_OK=1
for t in $TABLES; do
  src_n="$(count_rows "$SRC_DBNAME" "$t")"
  dst_n="$(count_rows "$TARGET_DB" "$t")"
  if [[ "$src_n" != "$dst_n" ]]; then
    echo "  ✗ $t: Quelle=$src_n  Ziel=$dst_n  (ABWEICHUNG)"
    ASSERT_OK=0
  else
    echo "  ✓ $t: $src_n Zeilen (Quelle = Ziel)"
  fi
done
[[ "$ASSERT_OK" -eq 1 ]] || die "Zeilenzahl-Vergleich fehlgeschlagen — Restore unvollständig."

# -----------------------------------------------------------------------------
# 6. Assertion B — ACL-/RLS-Sicherheitszustand auf der Ziel-DB.
# Ein vollständiger fachlicher Restore muss nicht nur Daten/DDL, sondern auch
# die PostgreSQL-Privilegien erhalten. Insbesondere dürfen die REVOKEs auf
# Audit-Tabellen und SECURITY-DEFINER-Funktionen nicht verloren gehen.
# -----------------------------------------------------------------------------
info "Assertion B: App-Rolle und sicherheitskritische ACLs prüfen…"

fremde="$(psql_db "$TARGET_DB" -tA -c "SELECT string_agg(rolname, ', ') FROM pg_catalog.pg_roles
  WHERE NOT rolsuper AND rolcanlogin AND rolname <> 'taxtronik_app'
    AND pg_catalog.has_database_privilege(oid, '$TARGET_DB', 'CONNECT')")"
[[ -z "$fremde" ]] || die "Die Kopie der Datenbank steht offen fuer: $fremde"

ACL_STATE="$(psql_db "$TARGET_DB" -tA <<'SQL'
SELECT concat_ws('|',
  (EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
     WHERE rolname = 'taxtronik_app'
       AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
       AND NOT rolreplication AND NOT rolbypassrls
       AND NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_roles elevated
          WHERE pg_catalog.pg_has_role('taxtronik_app', elevated.oid, 'SET')
            AND (elevated.rolsuper OR elevated.rolcreatedb OR elevated.rolcreaterole
              OR elevated.rolreplication OR elevated.rolbypassrls
              OR EXISTS (
                SELECT 1 FROM pg_catalog.pg_class owned
                JOIN pg_catalog.pg_namespace ns ON ns.oid = owned.relnamespace
                WHERE owned.relowner = elevated.oid AND ns.nspname = 'public'
                  AND owned.relkind IN ('r', 'p')
              ))
       )
  ))::text,
  has_schema_privilege('taxtronik_app', 'app', 'USAGE')::text,
  has_function_privilege('taxtronik_app', 'app.current_tenant_id()', 'EXECUTE')::text,
  has_function_privilege('taxtronik_app', 'app.destroy_gwg_check(uuid)', 'EXECUTE')::text,
  has_function_privilege('taxtronik_app', 'app.destroy_gwg_document_versions(uuid)', 'EXECUTE')::text,
  has_table_privilege('taxtronik_app', 'public.audit_log', 'SELECT')::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_log', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_log', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_log', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_seal', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_seal', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_seal', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_archive', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_archive', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_archive', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_anchor', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_anchor', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_anchor', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'INSERT'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_anchor_lease',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_systemakteur'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_nachricht_zustellung'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_portal_report'),
    'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.document_version', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_document_reference'),
    'DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.gwg_object_lock_extension'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.fibu_systemakteur'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.fibu_abholung'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.fibu_document_reference'),
    'DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.elster_uebermittlung'),
    'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.elster_uebermittlung_ereignis'),
    'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.staff_step_up_grant'),
    'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
      ) acl
     WHERE p.oid IN (
       'app.destroy_gwg_check(uuid)'::regprocedure,
       'app.assert_gwg_document_destruction_due(uuid)'::regprocedure,
       'app.destroy_gwg_document_versions(uuid)'::regprocedure,
       'app.allocate_reminder_ticket_number()'::regprocedure,
       'app.guard_reminder_ticket_identity()'::regprocedure
     )
       AND acl.grantee = 0
       AND acl.privilege_type = 'EXECUTE'
  ))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.client_reminder_counter',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  has_table_privilege('taxtronik_app', 'public.client_reminder_reference', 'SELECT')::text,
  has_table_privilege('taxtronik_app', 'public.client_reminder_reference', 'INSERT')::text,
  (NOT has_table_privilege('taxtronik_app', 'public.client_reminder_reference',
    'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_function_privilege('taxtronik_app', 'app.allocate_reminder_ticket_number()', 'EXECUTE')
    AND NOT has_function_privilege('taxtronik_app', 'app.guard_reminder_ticket_identity()', 'EXECUTE'))::text
);
SQL
)"
EXPECTED_ACL_STATE="true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true|true"
[[ "$ACL_STATE" == "$EXPECTED_ACL_STATE" ]] || \
  die "ACL-/REVOKE-Pruefung fehlgeschlagen: $ACL_STATE"

# Wirklich als eingeschränkte Rolle verbinden: Schema/Funktion müssen
# nutzbar sein, RLS muss ohne Tenant-Kontext gleichzeitig alle Tenant-Zeilen
# ausblenden. Welle 15: Die Rolleneinstellung lock_timeout (F-06) liegt nicht im
# Dump; restore.ts setzt sie in der neuen Ziel-DB (CANONICAL_ROLE_SETTINGS in
# packages/db/src/restore-security.ts), eine neue App-Verbindung muss sie sehen.
APP_PROBE="$(psql_app_db "$TARGET_DB" -tA -c \
  "SELECT current_user || '|' || COALESCE(app.current_tenant_id()::text, 'NULL') || '|' || (SELECT count(*) FROM tenant)::text || '|' || current_setting('lock_timeout')")"
EXPECTED_APP_PROBE="taxtronik_app|NULL|0|5s"
[[ "$APP_PROBE" == "$EXPECTED_APP_PROBE" ]] || \
  die "App-Rollen-/RLS-/Rolleneinstellungs-Probe fehlgeschlagen: $APP_PROBE (erwartet $EXPECTED_APP_PROBE)"
echo "  ✓ taxtronik_app funktionsfähig; kritische Grants/REVOKEs, RLS und lock_timeout intakt"

# -----------------------------------------------------------------------------
# 7. Assertion C (compliance-kritisch) — Audit-Hash-Chain auf der Ziel-DB.
#    Bricht die Chain auf der wiederhergestellten DB, ist das Backup für GoBD
#    wertlos. Daher harter Fehler.
# -----------------------------------------------------------------------------
info "Assertion C: verify:chain auf '$TARGET_DB'…"
werkzeug verify-chain ../../packages/evidence/src/cli/verify.ts

audit_rows="$(count_rows "$TARGET_DB" audit_log)"
if [[ -n "$EXPECTED_HEAD" ]]; then
  expected_tenant="${EXPECTED_HEAD%%:*}"
  expected_hash="${EXPECTED_HEAD#*:}"
  fixture_state="$(psql_db "$TARGET_DB" -tA -c "
    SELECT count(*) OVER () || ':' || encode(this_hash, 'hex')
    FROM audit_log WHERE tenant_id='$expected_tenant' ORDER BY id DESC LIMIT 1")"
  [[ "$fixture_state" == "2:$expected_hash" ]] || die "Die erwartete zweigliedrige Auditkette oder ihre Quellspitze fehlt im Restore."
fi

# -----------------------------------------------------------------------------
# Erfolg.
# -----------------------------------------------------------------------------
info "Restore-Selbsttest ERFOLGREICH."
echo "  Quelle: $SRC_DBNAME → Ziel: $TARGET_DB"
echo "  Verglichene Tabellen (Zeilen):"
for t in $TABLES; do
  echo "    $t = $(count_rows "$TARGET_DB" "$t")"
done
if [[ "$audit_rows" == 0 ]]; then
  echo "  Audit-Log im Ziel leer. Kein Nachweis einer wiederhergestellten Ereigniskette."
else
  echo "  Audit-Log im Ziel: $audit_rows Einträge. verify:chain erfolgreich beendet."
fi
