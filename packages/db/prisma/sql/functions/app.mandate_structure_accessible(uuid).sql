CREATE OR REPLACE FUNCTION app.mandate_structure_accessible(p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.mandate_structure_version version
     WHERE version.id = p_version_id
       AND version.tenant_id = app.current_tenant_id()
       AND CASE app.current_actor_type()
             WHEN 'SYSTEM' THEN true
             WHEN 'STAFF' THEN
               app.notification_recipient_has_access(
                 version.tenant_id, app.current_actor_id(), version.client_id)
               AND NOT EXISTS (
                 SELECT 1 FROM public.mandate_structure_node node
                  WHERE node.version_id = version.id
                    AND node.linked_client_id IS NOT NULL
                    AND app.notification_recipient_has_access(
                          version.tenant_id, app.current_actor_id(), node.linked_client_id)
                        IS NOT TRUE
               )
             ELSE false
           END
  )
$function$;
