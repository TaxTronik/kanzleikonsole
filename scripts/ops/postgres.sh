#!/usr/bin/env bash
# =============================================================================
# Postgres — Teil der Operator-CLI (./taxtronik).
#
# Warten auf einen gesunden Postgres-Container und Synchronisierung der
# Rollenpasswoerter aus .env (inklusive Owner- und Drill-Rolle, S-01, und
# Portalrolle).
#
# Wird ausschliesslich von scripts/ops-lib.sh gesourcet und nutzt deren
# Shell-Optionen, Pfade und Pins. Definiert nur Funktionen und
# domaenenlokale Konstanten; beim Laden hat die Datei keine Seitenwirkung.
# =============================================================================

# ---------------------------------------------------------------------------
# Hilfs-Ablaeufe fuer Initial-Deploy / rollback
# ---------------------------------------------------------------------------
wait_postgres_healthy() {
  info "Warten bis Postgres healthy ist"
  container_abwarten taxtronik-postgres || die "Postgres nach 120 s nicht healthy."
  info "Postgres healthy."
}

sql_literal() {
  local value
  value="$(printf '%s' "$1" | sed "s/'/''/g")"
  printf "'%s'" "$value"
}

# Jede Anmelderolle darf ihr Passwort, eigene Vorgaben (ALTER ROLE ... SET) und die
# Rechte ihrer kuenftigen Objekte (ALTER DEFAULT PRIVILEGES) aendern, auch die eines
# uebernommenen Webprozesses; PostgreSQL kann das nicht entziehen. Der Abgleich
# entfernt deshalb alles davon und setzt die kanonischen Vorgaben neu
# (CANONICAL_ROLE_SETTINGS in packages/db/src/restore-security.ts).
_role_settings_sql() {
  cat <<'SQL'
DO $$
DECLARE vorgabe record;
BEGIN
  FOR vorgabe IN
    SELECT r.rolname, d.datname
      FROM pg_db_role_setting s
      JOIN pg_roles r ON r.oid = s.setrole
      LEFT JOIN pg_database d ON d.oid = s.setdatabase
     WHERE r.rolname IN ('taxtronik_app', 'taxtronik_portal', 'taxtronik_owner', 'taxtronik_drill', 'n8n')
  LOOP
    EXECUTE format('ALTER ROLE %I', vorgabe.rolname)
      || coalesce(' IN DATABASE ' || quote_ident(vorgabe.datname), '') || ' RESET ALL';
  END LOOP;
  EXECUTE format('ALTER ROLE taxtronik_app IN DATABASE %I SET lock_timeout = %L', current_database(), '5s');
  EXECUTE format('ALTER ROLE taxtronik_portal IN DATABASE %I SET lock_timeout = %L', current_database(), '5s');
  EXECUTE format('ALTER ROLE taxtronik_portal IN DATABASE %I SET idle_in_transaction_session_timeout = %L', current_database(), '4s');
  EXECUTE format('ALTER ROLE taxtronik_portal IN DATABASE %I SET transaction_timeout = %L', current_database(), '20s');
END $$;
SQL
}

# Wortgleich RESET_DEFAULT_PRIVILEGES_STATEMENT in packages/db/src/restore-security.ts.
# pg_dump sichert solche Eintraege mit; die Abnahme jeder Wiederherstellung lehnt sie ab.
_default_privileges_sql() {
  cat <<'SQL'
DO $taxtronik_default_privileges$
DECLARE eintrag record;
BEGIN
  FOR eintrag IN
    SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I', pg_get_userbyid(a.defaclrole))
             || coalesce(' IN SCHEMA ' || quote_ident(n.nspname), '') AS vorgabe,
           CASE a.defaclobjtype WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES'
             WHEN 'f' THEN 'ROUTINES' WHEN 'T' THEN 'TYPES' WHEN 'n' THEN 'SCHEMAS'
             WHEN 'L' THEN 'LARGE OBJECTS' END AS art,
           a.defaclnamespace = 0 AS ueberall,
           pg_get_userbyid(a.defaclrole) AS rolle,
           ARRAY(SELECT DISTINCT CASE e.grantee WHEN 0 THEN 'PUBLIC'
                                   ELSE quote_ident(pg_get_userbyid(e.grantee)) END
                   FROM aclexplode(a.defaclacl) e) AS empfaenger
      FROM pg_default_acl a
      LEFT JOIN pg_namespace n ON n.oid = a.defaclnamespace
     WHERE pg_get_userbyid(a.defaclrole) IN
             ('taxtronik_app', 'taxtronik_portal', 'taxtronik_owner', 'taxtronik_drill', 'n8n')
  LOOP
    IF eintrag.empfaenger <> '{}' THEN
      EXECUTE format('%s REVOKE ALL ON %s FROM %s', eintrag.vorgabe, eintrag.art,
                     array_to_string(eintrag.empfaenger, ', '));
    END IF;
    -- Ein Eintrag ohne Schema verschwindet erst, wenn er dem Auslieferungszustand gleicht.
    IF eintrag.ueberall THEN
      EXECUTE format('%s GRANT ALL ON %s TO %I%s', eintrag.vorgabe, eintrag.art, eintrag.rolle,
                     CASE WHEN eintrag.art IN ('ROUTINES', 'TYPES') THEN ', PUBLIC' ELSE '' END);
    END IF;
  END LOOP;
END $taxtronik_default_privileges$;
SQL
}

# Aendert eine Rolle in diesem Moment ihr eigenes Passwort, bricht PostgreSQL den
# Abgleich ab ("tuple concurrently updated"). Die Sperre laesst Anmeldungen zu,
# wartet laufende Aenderungen an Rollen ab und reiht weitere dahinter ein. Gilt
# bis zum Ende der Transaktion.
_role_lock_sql() {
  cat <<'SQL'
SET LOCAL lock_timeout = '5s';
LOCK TABLE pg_authid, pg_db_role_setting IN SHARE ROW EXCLUSIVE MODE;
SQL
}

# PUBLIC darf jede Datenbank des Servers oeffnen und dort temporaere Tabellen und
# grosse Objekte anlegen. Die Dienste brauchen nur ihre eigene, die Drill-Rolle
# dazu `postgres` zum Anlegen der Wegwerf-DB; n8n gehoert seine Datenbank. Eine
# offene Sitzung an der Vorlage template1 verhindert jedes CREATE DATABASE.
_database_access_sql() {
  cat <<'SQL'
REVOKE ALL ON DATABASE postgres, template1 FROM PUBLIC;
GRANT CONNECT ON DATABASE postgres TO taxtronik_drill;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_database WHERE datname = 'n8n') THEN
    REVOKE ALL ON DATABASE n8n FROM PUBLIC;
  END IF;
END $$;
SQL
}

# Idempotentes CREATE/ALTER einer Login-Rolle mit festen Attributen. Das
# Passwort steht nur als SQL-Literal im stdin von psql, nie in Argumenten.
_sync_login_role_sql() {
  local role="$1" attributes="$2" password_literal="$3"
  printf "DO \$\$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '%s') THEN EXECUTE format('ALTER ROLE %s WITH LOGIN %s PASSWORD %%L', %s); ELSE EXECUTE format('CREATE ROLE %s LOGIN %s PASSWORD %%L', %s); END IF; END \$\$;\n" \
    "$role" "$role" "$attributes" "$password_literal" "$role" "$attributes" "$password_literal"
}

sync_postgres_roles_from_env() {
  require_cmd docker
  require_env POSTGRES_PASSWORD TAXTRONIK_APP_PASSWORD TAXTRONIK_PORTAL_PASSWORD \
    TAXTRONIK_OWNER_PASSWORD TAXTRONIK_DRILL_PASSWORD N8N_DB_PASSWORD
  local pg_pw app_pw portal_pw owner_pw drill_pw n8n_pw
  pg_pw="$(sql_literal "$POSTGRES_PASSWORD")"
  app_pw="$(sql_literal "$TAXTRONIK_APP_PASSWORD")"
  portal_pw="$(sql_literal "$TAXTRONIK_PORTAL_PASSWORD")"
  owner_pw="$(sql_literal "$TAXTRONIK_OWNER_PASSWORD")"
  drill_pw="$(sql_literal "$TAXTRONIK_DRILL_PASSWORD")"
  n8n_pw="$(sql_literal "$N8N_DB_PASSWORD")"

  info "Postgres-Rollenpasswoerter mit .env synchronisieren"
  {
    _role_lock_sql
    printf 'ALTER ROLE taxtronik WITH PASSWORD %s;\n' "$pg_pw"
    _sync_login_role_sql taxtronik_app \
      "NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS" "$app_pw"
    # Portalprozess: nie Personal oder System; Rechte vergeben die Migrationen ab
    # 20261231100000_portalrolle. Der Server hat eine gemeinsame Zahl an
    # Verbindungen; das Portal bekommt die seines Pools und fuenf fuer den Wechsel
    # des Containers.
    _sync_login_role_sql taxtronik_portal \
      "NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT $(( ${PORTAL_DB_POOL_MAX:-10} + 5 ))" "$portal_pw"
    # S-01: Owner-Verbindung von app/worker. BYPASSRLS wie bisher, aber kein
    # Superuser; Grants vergibt die Migration 20261006160000.
    _sync_login_role_sql taxtronik_owner \
      "NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS" "$owner_pw"
    # S-01: Restore-Drill des Workers: nur eigene Wegwerf-DBs (CREATEDB).
    _sync_login_role_sql taxtronik_drill \
      "NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS" "$drill_pw"
    printf "DO \$\$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'n8n') THEN EXECUTE format('ALTER ROLE n8n WITH PASSWORD %%L', %s); END IF; END \$\$;\n" "$n8n_pw"
    _role_settings_sql
    _default_privileges_sql
    _database_access_sql
  } | docker exec -i taxtronik-postgres psql -U taxtronik -d taxtronik -v ON_ERROR_STOP=1 --single-transaction ||
    die "Rollenabgleich gescheitert, nichts geaendert. Bei 'lock timeout' haelt eine andere Sitzung die Rollen fest: ./taxtronik compose stop portal, dann erneut."
}
