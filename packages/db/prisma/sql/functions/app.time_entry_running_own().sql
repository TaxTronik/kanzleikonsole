CREATE OR REPLACE FUNCTION app.time_entry_running_own()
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
