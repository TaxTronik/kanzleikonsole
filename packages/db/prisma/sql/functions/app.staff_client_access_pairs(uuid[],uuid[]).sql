CREATE OR REPLACE FUNCTION app.staff_client_access_pairs(p_client_ids uuid[], p_staff_ids uuid[])
 RETURNS TABLE(client_id uuid, staff_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  -- p_client_ids[i] gehört zu p_staff_ids[i].
  SELECT DISTINCT pair.client_id, pair.staff_id
    FROM unnest(p_client_ids, p_staff_ids) AS pair(client_id, staff_id)
   -- Ohne Mandant hieße „hat Zugriff“ in der Prüfung unten nur „gehört zur Kanzlei“.
   WHERE pair.client_id IS NOT NULL
     -- Personal fragt nur zu Mandanten, die es selbst öffnen darf. Kontakte erhalten ihre
     -- Empfänger über app.client_event_recipients.
     AND (
       (SELECT app.client_scope() = 'ALL')
       OR ((SELECT app.current_actor_type() = 'STAFF')
           AND app.notification_recipient_has_access(
             app.current_tenant_id(), app.current_actor_id(), pair.client_id))
     )
     AND app.notification_recipient_has_access(
       app.current_tenant_id(), pair.staff_id, pair.client_id)
$function$;
