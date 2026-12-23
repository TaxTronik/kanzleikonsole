CREATE OR REPLACE FUNCTION app.gwg_structure_binding_revision(checkid uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
 SELECT coalesce(max(b.revision),0) FROM gwg_structure_binding b
 WHERE b.gwg_check_id=checkid AND b.tenant_id=app.current_tenant_id()
 AND (app.current_actor_type()='SYSTEM' OR (app.current_actor_type()='STAFF'
 AND app.notification_staff_can_access_client(b.tenant_id,app.current_actor_id(),b.client_id)))
$function$;
