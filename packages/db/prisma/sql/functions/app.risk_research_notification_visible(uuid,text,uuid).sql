CREATE OR REPLACE FUNCTION app.risk_research_notification_visible(p_tenant_id uuid, p_result_id text, p_staff_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_tenant_id = app.current_tenant_id()
    AND (app.current_actor_type() = 'SYSTEM' OR
         (app.current_actor_type() = 'STAFF' AND (p_staff_id IS NULL OR p_staff_id = app.current_actor_id())))
    AND app.risk_research_result_visible_to_staff(
      p_tenant_id, p_result_id, p_staff_id, COALESCE(p_staff_id, app.current_actor_id())
    )
$function$;
