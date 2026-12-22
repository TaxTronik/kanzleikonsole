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
