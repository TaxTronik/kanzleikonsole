CREATE OR REPLACE FUNCTION app.staff_has_permission(p_permission text)
 RETURNS boolean
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT COALESCE(
    app.expansion_staff_permission(app.current_tenant_id(), app.current_actor_id(), p_permission),
    FALSE
  )
$function$;
