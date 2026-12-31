CREATE OR REPLACE FUNCTION app.time_entry_stop_own()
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
