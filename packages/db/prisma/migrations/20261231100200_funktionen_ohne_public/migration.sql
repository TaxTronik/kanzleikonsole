-- ACCESS-TENANT-RLS-001: Keine Funktion der Anwendung ist für PUBLIC ausführbar.
--
-- PostgreSQL gibt jeder neuen Funktion EXECUTE für alle Rollen. Bei taxtronik_app und
-- taxtronik_owner fiel das nicht auf; für taxtronik_portal wäre es ein Recht, das niemand
-- vergeben hat. Beide Betriebsrollen behalten, was sie bisher über PUBLIC hatten.
--
-- Triggerfunktionen bekommen keinen Ersatz: PostgreSQL prüft EXECUTE beim Anlegen des
-- Triggers, nicht beim Auslösen. Funktionen der Erweiterungen (pgcrypto, pg_trgm, citext)
-- bleiben, wie die Erweiterung sie anlegt.
BEGIN;

DO $ohne_public$
DECLARE
  funktion RECORD;
BEGIN
  FOR funktion IN
    SELECT p.oid::regprocedure AS name,
           p.prorettype = 'pg_catalog.trigger'::regtype AS ist_trigger
      FROM pg_catalog.pg_proc p
     WHERE p.pronamespace IN ('app'::regnamespace, 'public'::regnamespace)
       AND EXISTS (
         SELECT 1
           FROM pg_catalog.aclexplode(
                  COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) recht
          WHERE recht.grantee = 0 AND recht.privilege_type = 'EXECUTE'
       )
       AND NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_depend d
          WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
       )
     ORDER BY p.oid
  LOOP
    IF NOT funktion.ist_trigger THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION %s TO taxtronik_app, taxtronik_owner', funktion.name);
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', funktion.name);
  END LOOP;
END
$ohne_public$;

-- Auch PostgreSQL selbst gibt PUBLIC Funktionen, die andere treffen:
-- * lo_*: Ein großes Objekt, das der Rolle der Sicherung verschlossen ist, bricht pg_dump ab. Das
--   Schema nutzt keine.
-- * pg_advisory_*: Frei gewählte Schlüssel halten alles an, was die Kanzlei damit ordnet, etwa die
--   Prüfkette. Das Portal ordnet über Zeilensperren und über Funktionen als Eigentümer.
DO $serverfunktionen$
DECLARE
  funktion RECORD;
BEGIN
  FOR funktion IN
    SELECT p.oid::regprocedure AS name, p.proname LIKE 'pg\_%' AS ist_sperre
      FROM pg_catalog.pg_proc p
     WHERE p.pronamespace = 'pg_catalog'::regnamespace
       AND p.proname ~ '^(lo_.*|loread|lowrite|pg_(try_)?advisory_.*)$'
     ORDER BY p.oid
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', funktion.name);
    IF funktion.ist_sperre THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION %s TO taxtronik_app, taxtronik_owner', funktion.name);
    END IF;
  END LOOP;
END
$serverfunktionen$;

COMMIT;
