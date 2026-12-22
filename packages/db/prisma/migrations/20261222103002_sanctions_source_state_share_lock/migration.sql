-- GWG-SCREENING-001 / ACCESS-TENANT-RLS-001.
--
-- app.lock_sanctions_source_state: hält den EU-Quellenstand der eigenen Kanzlei
-- für die GwG-Entscheidung fest. Unter RLS liefert SELECT ... FOR SHARE nur
-- Zeilen, die der Akteur auch ändern darf. Den Quellenstand ändern nur
-- ADMIN/PARTNER und System; zugeordnete Berufsträger ohne Leitungsrolle lasen
-- ihn deshalb ohne Sperre, und ein neuer oder als fehlerhaft vermerkter Stand
-- konnte die Freigabe überholen. Die Funktion sperrt genau diese Zeile (geteilt,
-- bis zum Commit), ändert nichts und gibt nur zurück, ob es sie gibt. Zulässig
-- für dieselben Akteure wie sanctions_source_state_select.
--
-- Additiv: Der bisherige Code läuft unverändert weiter.
BEGIN;

CREATE OR REPLACE FUNCTION app.lock_sanctions_source_state(p_tenant_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF p_tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RETURN FALSE;
  END IF;
  IF app.current_actor_type() IS DISTINCT FROM 'SYSTEM'
     AND (
       app.current_actor_type() IS DISTINCT FROM 'STAFF'
       OR app.notification_staff_actor_is_active(p_tenant_id, app.current_actor_id()) IS NOT TRUE
     ) THEN
    RETURN FALSE;
  END IF;
  PERFORM 1
    FROM public.sanctions_source_state source
   WHERE source.tenant_id = p_tenant_id
   FOR SHARE;
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION app.lock_sanctions_source_state(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_sanctions_source_state(UUID) TO taxtronik_app;
GRANT EXECUTE ON FUNCTION app.lock_sanctions_source_state(UUID) TO taxtronik_owner;

COMMIT;
