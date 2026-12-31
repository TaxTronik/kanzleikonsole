-- ACCESS-TENANT-RLS-001: Der Portalprozess meldet sich mit einer eigenen Rolle an.
--
-- Bisher nutzten Kanzlei und Portal dieselbe Rolle. Wer im Portalprozess Code ausführt,
-- konnte sich damit in der Datenbank als Personal ausgeben: Die Akteurart ist ein Wert der
-- Sitzung, den jede Verbindung frei setzt. taxtronik_portal kennt nur Kontakte und Gäste
-- (nächste Migration) und erreicht nur Tabellen, Spalten und Funktionen, die ein Portalweg
-- braucht (packages/db/src/testing/portalrechte.ts).
--
-- Die Rolle entsteht ohne LOGIN. Passwort und LOGIN setzt nur der Betrieb aus
-- TAXTRONIK_PORTAL_PASSWORD (scripts/ops/postgres.sh, infra/scripts/postgres-init.sh).
-- Default-Privilegien bekommt sie nicht: Eine neue Tabelle ist für das Portal zu.

-- Anlage und Prüfung stehen vor BEGIN: Scheitert sie in einer offenen Transaktion, zeigt
-- `prisma migrate deploy` nur „current transaction is aborted“ statt dieser Meldung.
DO $portalrolle$
DECLARE
  rolle pg_catalog.pg_roles%ROWTYPE;
  abweichung TEXT;
BEGIN
  SELECT * INTO rolle FROM pg_catalog.pg_roles WHERE rolname = 'taxtronik_portal';
  IF rolle.oid IS NULL THEN
    CREATE ROLE taxtronik_portal
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    SELECT * INTO rolle FROM pg_catalog.pg_roles WHERE rolname = 'taxtronik_portal';
  END IF;

  -- Eine vorhandene Rolle dieses Namens wird nicht zurechtgebogen: Weicht sie ab, hat
  -- jemand sie für etwas anderes angelegt oder erweitert, und das soll auffallen.
  abweichung := concat_ws(', ',
    CASE WHEN rolle.rolsuper THEN 'SUPERUSER' END,
    CASE WHEN rolle.rolcreatedb THEN 'CREATEDB' END,
    CASE WHEN rolle.rolcreaterole THEN 'CREATEROLE' END,
    CASE WHEN rolle.rolreplication THEN 'REPLICATION' END,
    CASE WHEN rolle.rolbypassrls THEN 'BYPASSRLS' END,
    CASE WHEN EXISTS (
      SELECT 1 FROM pg_catalog.pg_auth_members m WHERE rolle.oid IN (m.member, m.roleid)
    ) THEN 'Mitgliedschaft' END,
    CASE WHEN EXISTS (
      SELECT 1 FROM pg_catalog.pg_shdepend d
       WHERE d.refclassid = 'pg_catalog.pg_authid'::regclass
         AND d.refobjid = rolle.oid AND d.deptype = 'o'
    ) THEN 'eigene Objekte' END,
    CASE WHEN EXISTS (
      SELECT 1 FROM pg_catalog.pg_default_acl a
       WHERE a.defaclrole = rolle.oid
          OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(a.defaclacl) e WHERE e.grantee = rolle.oid)
    ) THEN 'Default-Privilegien' END
  );
  IF abweichung <> '' THEN
    RAISE EXCEPTION 'PORTALROLLE_ABWEICHEND: taxtronik_portal hat Rechte, die sie nicht haben darf (%).',
      abweichung
      USING ERRCODE = 'invalid_role_specification',
            HINT = 'Rolle prüfen und die genannten Rechte entziehen, dann erneut migrieren.';
  END IF;
END
$portalrolle$;

BEGIN;

-- Ausdrücklich, obwohl PUBLIC die Schemas heute benutzen darf.
GRANT USAGE ON SCHEMA public TO taxtronik_portal;
GRANT USAGE ON SCHEMA app TO taxtronik_portal;

-- lock_timeout wie bei taxtronik_app (20261007140000_app_role_lock_timeout): Eine Zeilensperre,
-- die nach 5 s noch fehlt, endet als eigener Fehler, bevor sie den Pool des Portals erschöpft.
--
-- Bleibt der Portalprozess mitten in einer Transaktion stehen, hält sie ihre Sperren, auch die
-- der Prüfkette. Nach 4 s ohne Anweisung beendet PostgreSQL sie, bevor die Kanzlei nach ihren
-- 5 s aufgibt. Eine laufende Anweisung endet mit der Transaktion nach 20 s; das Portal selbst
-- gibt nach 15 s auf (TX_OPTIONS in tenant-context.ts).
DO $portal_zeitgrenzen$
BEGIN
  EXECUTE format(
    'ALTER ROLE taxtronik_portal IN DATABASE %I SET lock_timeout = %L',
    current_database(),
    '5s'
  );
  EXECUTE format(
    'ALTER ROLE taxtronik_portal IN DATABASE %I SET idle_in_transaction_session_timeout = %L',
    current_database(),
    '4s'
  );
  EXECUTE format(
    'ALTER ROLE taxtronik_portal IN DATABASE %I SET transaction_timeout = %L',
    current_database(),
    '20s'
  );
END
$portal_zeitgrenzen$;

COMMIT;
