-- ACCESS-CLIENT-MODE-001.
--
-- Entfällt der Mandantenzugriff während eines laufenden Timers, darf die Person ihren
-- Eintrag weiter beenden; sonst liefe er unbegrenzt und verhinderte jeden neuen
-- (time_entry_one_running_per_staff). Beides gilt unabhängig davon, ob sie die Zeile
-- noch lesen darf. Die Funktionen nennen deshalb weder Mandant noch Beschreibung und
-- schreiben nur die Endzeit.
BEGIN;

CREATE FUNCTION app.time_entry_running_own()
 RETURNS TABLE(entry_id uuid, started_at timestamp without time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT entry.id, entry.started_at
    FROM public.time_entry entry
   WHERE entry.staff_id = app.current_actor_id()
     AND entry.tenant_id = app.current_tenant_id()
     AND entry.ended_at IS NULL
     AND app.current_actor_type() = 'STAFF'
     AND app.notification_recipient_has_access(entry.tenant_id, entry.staff_id, NULL)
$function$;
REVOKE ALL ON FUNCTION app.time_entry_running_own() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.time_entry_running_own() TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.time_entry_stop_own()
 RETURNS TABLE(entry_id uuid, started_at timestamp without time zone, ended_at timestamp without time zone)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  -- Den Beginn setzt die Anwendung nach ihrer eigenen Uhr; das Ende liegt nie davor.
  UPDATE public.time_entry entry
     SET ended_at = GREATEST(entry.started_at, timezone('UTC', clock_timestamp())),
         updated_at = timezone('UTC', clock_timestamp())
   WHERE entry.staff_id = app.current_actor_id()
     AND entry.tenant_id = app.current_tenant_id()
     AND entry.ended_at IS NULL
     AND app.current_actor_type() = 'STAFF'
     AND app.notification_recipient_has_access(entry.tenant_id, entry.staff_id, NULL)
  RETURNING entry.id, entry.started_at, entry.ended_at
$function$;
REVOKE ALL ON FUNCTION app.time_entry_stop_own() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.time_entry_stop_own() TO taxtronik_app, taxtronik_owner;

COMMIT;
