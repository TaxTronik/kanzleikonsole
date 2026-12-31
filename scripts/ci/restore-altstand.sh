#!/usr/bin/env bash
# =============================================================================
# Dump eines aelteren Migrationsstands auf eine Datenbank mit aktuellem Schema:
# der dokumentierte Rueckweg ueber Migrationen hinweg
# (docs/operations/disaster-recovery.md, Abschnitte 3.5 und 9.2).
# Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001, MAIL-OUTBOX-001,
# TAX-DEADLINE-AUTOREQUEST-001, WORKFLOW-LIFECYCLE-001
#
#   bash scripts/ci/restore-altstand.sh
#
# Faehrt den Weg des Betreibers: run_restore (scripts/ops/restore.sh) ->
# restore.ts -> pg_restore, mit echtem pg_dump. restore.ts laeuft hier aus dem
# Checkout statt im Werkzeug-Container: Die Datenbank des Jobs liegt auf einem
# Port, den der Container nicht erreicht. Den Aufruf des Containers pruefen die
# Ops-Tests (ops-lib.test.sh, werkzeug-compose.test.mjs). Geprueft werden:
#   1. ohne --confirm-overwrite bleibt die gefuellte Datenbank unveraendert,
#   2. ein Absturz (SIGKILL) mitten in pg_restore laesst sie unveraendert,
#   3. derselbe Aufruf laeuft danach durch, der Rest des Absturzes ist weg,
#   4. die Datenbank traegt genau den alten Stand samt Daten und App-Rechten;
#      beim Sichern wartender Versand ist angehalten und gemeldet, in der
#      gesicherten Datenbank bleibt er unberuehrt,
#   5. der bisherige Stand liegt vollstaendig in der gesperrten Kopie,
#   6. auf dem alten Stand laufen die spaeteren Migrationen wieder durch,
#   7. ein beschaedigter Dump laesst die Datenbank unveraendert,
#   8. die Datenbank einer Erstinstallation (Extensions, Standardrechte wie nach
#      postgres-init.sh) gilt als leer und traegt danach die Rechte des Dumps;
#      Reste ohne Tabellen (Schema, Funktion) verlangen --confirm-overwrite.
#
# Voraussetzungen: PGHOST, PGPORT, PGUSER (Superuser), PGPASSWORD, PGDATABASE
# (vollstaendig migriert, nur als Vorlage gelesen, keine offenen Verbindungen),
# PostgreSQL-Client in der Major-Version des Servers. Legt nur Datenbanken mit
# zufaelligem Namen an und entfernt nur diese.
# =============================================================================
set -euo pipefail
export LC_ALL=C

[[ ${CI:-} == true ]] || { echo "Nur in CI oder mit CI=true gegen eine Wegwerf-Instanz." >&2; exit 1; }
: "${PGHOST:?}" "${PGPORT:?}" "${PGUSER:?}" "${PGPASSWORD:?}" "${PGDATABASE:?}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Vor den Migrationen des Tax-CMS und von fibu: Deren Tabellen haengen per
# Fremdschluessel an Objekten dieses Stands und fehlen im Dump.
cutoff=20261007160200_portal_inbox_staff_search_candidates
work="$(mktemp -d)"
# Kurz: Mit dem Zusatz `_vor_restore_<zeit>_<kennung>` bleibt der Name unter 63 Byte.
base="tt_altstand_$(node -p 'require("node:crypto").randomBytes(4).toString("hex")')"
old="${base}_quelle"
target="${base}_ziel"
template="$PGDATABASE"
export PGDATABASE=postgres PGOPTIONS='-c client_min_messages=warning'

fail() { echo "FEHLER: $*" >&2; exit 1; }
sql() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
own_databases() { sql -c "SELECT datname FROM pg_database WHERE datname LIKE '${base}%' ORDER BY 1"; }
# shellcheck disable=SC2317,SC2329 # Aufruf ueber trap
cleanup() {
  local rc=$? name
  while IFS= read -r name; do
    [[ -z "$name" ]] || dropdb --force "$name" || rc=1
  done < <(own_databases)
  rm -rf "$work"
  exit "$rc"
}
trap cleanup EXIT

# Operator-Funktion ohne .env und Docker; die Verbindung kommt aus der Umgebung.
restore() {
  (
    # shellcheck source=../ops-lib.sh
    source "$root/scripts/ops-lib.sh"
    # shellcheck source=../tests/werkzeug-ersatz.sh
    source "$root/scripts/tests/werkzeug-ersatz.sh"
    # shellcheck disable=SC2034 # liest werkzeug_aus_dem_checkout
    REPO_ROOT="$root"
    # shellcheck disable=SC2317,SC2329 # ersetzen den Container in run_restore
    werkzeug() { werkzeug_aus_dem_checkout "$@"; }
    # shellcheck disable=SC2317,SC2329
    restore_target_url() { printf '%s' "$1"; }
    run_restore "$@"
  )
}
target_url="postgresql://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/$target?schema=public"
ledger() { sql -d "$1" -c "SELECT count(*) || ' bis ' || max(migration_name) FROM _prisma_migrations"; }
fingerprint() {
  sql -d "$1" -c "SELECT (SELECT oid FROM pg_database WHERE datname = current_database())
    || '|' || (SELECT count(*) FROM pg_class) || '|' || (SELECT count(*) FROM tenant)
    || '|' || (SELECT count(*) FROM audit_log)"
}

echo "[altstand] Alten Stand bis $cutoff aufbauen und sichern"
createdb "$old"
{
  echo "\\i '$root/packages/db/prisma/init/01_bootstrap.sql'"
  cat <<'SQL'
CREATE TABLE "_prisma_migrations" (
  "id" VARCHAR(36) PRIMARY KEY NOT NULL,
  "checksum" VARCHAR(64) NOT NULL,
  "finished_at" TIMESTAMPTZ,
  "migration_name" VARCHAR(255) NOT NULL,
  "logs" TEXT,
  "rolled_back_at" TIMESTAMPTZ,
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);
SQL
  for file in "$root"/packages/db/prisma/migrations/2*/migration.sql; do
    name="${file%/migration.sql}"; name="${name##*/}"
    [[ "$name" > "$cutoff" ]] && break
    printf "INSERT INTO _prisma_migrations (id, checksum, migration_name) VALUES (gen_random_uuid()::text, '%s', '%s');\n" \
      "$(sha256sum "$file" | cut -d' ' -f1)" "$name"
    printf "\\i '%s'\nRESET ALL;\n" "$file"
    printf "UPDATE _prisma_migrations SET finished_at = now(), applied_steps_count = 1 WHERE migration_name = '%s';\n" "$name"
  done
} >"$work/alt.sql"
sql -d "$old" -f "$work/alt.sql" >/dev/null
sql -d "$old" -f "$root/scripts/ci/migration-cutoff/los-ziehung-fixtures.sql"
sql -d "$old" -f "$root/scripts/ci/migration-cutoff/wartender-versand-fixtures.sql"
pg_dump --format=custom --no-owner --compress=6 -d "$old" -f "$work/alt.dump"
old_ledger="$(ledger "$old")"
old_tables="$(sql -d "$old" -c "SELECT count(*) FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace")"

echo "[altstand] Aktuellen Stand als Ziel bereitstellen"
createdb --template="$template" "$target"
sql -d "$target" -c "INSERT INTO tenant (id, slug, name, updated_at)
  VALUES ('10000000-0000-4000-8000-0000000a1757', 'nur-neu', 'Nur im neuen Stand', now())"
[[ "$(ledger "$target")" != "$old_ledger" ]] || fail "Quelle und Ziel haben denselben Migrationsstand."
before="$(fingerprint "$target")"

echo "[altstand] 1. Ohne --confirm-overwrite"
if restore --file "$work/alt.dump" --target-url "$target_url" >"$work/1" 2>&1; then
  fail "Restore in eine gefuellte Datenbank ohne --confirm-overwrite angenommen."
fi
grep -Fq 'ZIEL-DB IST NICHT LEER' "$work/1" || { cat "$work/1"; fail "Unerwartete Meldung."; }
[[ "$(fingerprint "$target")" == "$before" ]] || fail "Ziel nach abgewiesenem Restore veraendert."

echo "[altstand] 2. Absturz mitten in pg_restore"
# Ersetzt pg_restore, wartet auf seine laufende Transaktion und beendet dann
# restore.ts (Elternprozess) und pg_restore hart, wie bei OOM oder Stromausfall.
cat >"$work/pg_restore-absturz" <<'STUB'
#!/usr/bin/env bash
pg_restore "$@" &
child=$!
for _ in $(seq 1 2000); do
  state="$(PGOPTIONS='' psql -X -At -d postgres -c "SELECT count(*) FROM pg_stat_activity
    WHERE application_name = 'pg_restore' AND datname LIKE '$ALTSTAND_BASE%' AND query ~ '^(COPY|CREATE INDEX|ALTER TABLE)'")"
  if [[ "$state" != 0 ]]; then
    echo abgestuerzt >"$ALTSTAND_MARK"
    kill -9 "$PPID" "$child"
    exit 137
  fi
  kill -0 "$child" 2>/dev/null || break
done
wait "$child"
STUB
chmod 700 "$work/pg_restore-absturz"
if ALTSTAND_BASE="$base" ALTSTAND_MARK="$work/mark" PG_RESTORE_PATH="$work/pg_restore-absturz" \
    restore --file "$work/alt.dump" --target-url "$target_url" --confirm-overwrite >"$work/2" 2>&1; then
  fail "Abgestuerzter Restore meldet Erfolg."
fi
[[ -s "$work/mark" ]] || { cat "$work/2"; fail "pg_restore wurde nicht mittendrin beendet."; }
[[ "$(fingerprint "$target")" == "$before" ]] || fail "Ziel nach Absturz veraendert."
own_databases | grep -q "^${target}_restore_neu_" || fail "Der Absturz hat keinen Rest hinterlassen; Fall nicht getroffen."

echo "[altstand] 3. Wiederanlauf mit demselben Aufruf"
restore --file "$work/alt.dump" --target-url "$target_url" --confirm-overwrite >"$work/3" 2>&1 || {
  cat "$work/3"; fail "Restore des alten Dumps auf das neuere Schema fehlgeschlagen."
}
cat "$work/3"
if own_databases | grep '_restore_neu_'; then fail "Rest eines Restore-Laufs geblieben."; fi

echo "[altstand] 4. Alter Stand mit Daten und App-Rechten"
[[ "$(ledger "$target")" == "$old_ledger" ]] || fail "Migrationsstand: $(ledger "$target"), erwartet $old_ledger"
[[ "$(sql -d "$target" -c "SELECT count(*) FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace")" == "$old_tables" ]] || \
  fail "Anzahl der Tabellen weicht vom alten Stand ab."
[[ "$(sql -d "$target" -c "SELECT count(*) || '|' || count(*) FILTER (WHERE slug = 'nur-neu') FROM tenant")" == '3|0' ]] || \
  fail "Daten entsprechen nicht dem Dump."
[[ "$(sql -d "$target" -c "SELECT count(*) FROM audit_log WHERE id BETWEEN 9150001 AND 9150004")" == 4 ]] || \
  fail "Audit-Eintraege des Dumps fehlen."
sql -d "$target" -f "$root/scripts/ci/migration-cutoff/wartender-versand-asserts.sql"
held='Wartender Versand angehalten (Mandanten-E-Mails: 2, Mails zu automatischen Anforderungen: 1, n8n-Zustellungen: 1, n8n-Ereignisse: 2).'
grep -Fq "$held" "$work/3" || fail "Die Ausgabe nennt den angehaltenen Versand nicht: $held"
[[ "$(sql -d "$old" -c "SELECT count(*) FROM mail_outbox WHERE status IN ('QUEUED', 'RETRY_PENDING')")" == 2 ]] || \
  fail "Der Restore hat Auftraege der gesicherten Datenbank veraendert."
app="$(PGUSER=taxtronik_app PGPASSWORD="${ALTSTAND_APP_PASSWORD:-taxtronik_app}" sql -d "$target" \
  -c "SELECT count(*) || '|' || current_setting('lock_timeout') FROM tenant")"
[[ "$app" == '0|5s' ]] || fail "App-Rolle: $app (erwartet 0|5s: RLS ohne Kontext, lock_timeout)"

echo "[altstand] 5. Bisheriger Stand"
retained="$(own_databases | grep "^${target}_vor_restore_")"
grep -Fq "$retained" "$work/3" || fail "Die Ausgabe nennt die Kopie $retained nicht."
if sql -d "$retained" -c 'SELECT 1' >/dev/null 2>&1; then fail "Die Kopie nimmt Verbindungen an."; fi
sql -c "ALTER DATABASE \"$retained\" WITH ALLOW_CONNECTIONS true"
[[ "$(fingerprint "$retained")" == "$before" ]] || fail "Bisheriger Stand unvollstaendig."

echo "[altstand] 6. Spaetere Migrationen auf dem alten Stand"
( cd "$root" && DATABASE_URL="$target_url" pnpm --filter @taxtronik/db exec prisma migrate deploy ) >"$work/6" 2>&1 || {
  tail -40 "$work/6"; fail "Migrationen auf dem wiederhergestellten Stand fehlgeschlagen."
}
current="$(cd "$root/packages/db/prisma/migrations" && printf '%s\n' 2*/ | tr -d / | sort | awk 'END { print NR " bis " $0 }')"
[[ "$(ledger "$target")" == "$current" ]] || fail "Migrationsstand nach dem Update: $(ledger "$target"), erwartet $current"
sql -d "$target" -f "$root/scripts/ci/migration-cutoff/los-ziehung-asserts.sql"

echo "[altstand] 7. Beschaedigter Dump"
before="$(fingerprint "$target")"
head -c "$(($(stat -c %s "$work/alt.dump") * 2 / 3))" "$work/alt.dump" >"$work/kaputt.dump"
if restore --file "$work/kaputt.dump" --target-url "$target_url" --confirm-overwrite >"$work/7" 2>&1; then
  fail "Beschaedigter Dump eingespielt."
fi
grep -Fq "Die bisherige Datenbank $target ist unverändert." "$work/7" || { cat "$work/7"; fail "Meldung zum Zustand fehlt."; }
[[ "$(fingerprint "$target")" == "$before" ]] || fail "Ziel nach beschaedigtem Dump veraendert."
if own_databases | grep '_restore_neu_'; then fail "Rest nach beschaedigtem Dump geblieben."; fi

echo "[altstand] 8. Leeres Ziel und Reste ohne Tabellen"
createdb "${base}_leer"
sql -d "${base}_leer" -f "$root/packages/db/prisma/init/01_bootstrap.sql"
restore --file "$work/alt.dump" --target-url "${target_url/_ziel?/_leer?}" >"$work/8a" 2>&1 || {
  cat "$work/8a"; fail "Restore in die Datenbank einer Erstinstallation fehlgeschlagen."
}
[[ "$(ledger "${base}_leer")" == "$old_ledger" ]] || fail "Leeres Ziel: falscher Stand."
for rest in "CREATE SCHEMA app" "CREATE FUNCTION public.rest() RETURNS int LANGUAGE sql RETURN 1"; do
  createdb "${base}_rest"
  sql -d "${base}_rest" -c "$rest"
  if restore --file "$work/alt.dump" --target-url "${target_url/_ziel?/_rest?}" >"$work/8b" 2>&1; then
    fail "Ziel mit Resten ohne --confirm-overwrite angenommen: $rest"
  fi
  grep -Fq 'ZIEL-DB IST NICHT LEER' "$work/8b" || { cat "$work/8b"; fail "Unerwartete Meldung zu: $rest"; }
  dropdb "${base}_rest"
done

echo "[altstand] OK: Dump von $cutoff ersetzt den aktuellen Stand; Abbruch, Wiederanlauf und Kopie geprueft."
