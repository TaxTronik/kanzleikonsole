CREATE OR REPLACE FUNCTION app.workflow_step_accessible(p_item_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT app.current_actor_type() = 'STAFF' AND EXISTS (
    SELECT 1
      FROM public.workflow_item item
      JOIN public.workflow_instance instance ON instance.id = item.instance_id
     WHERE item.id = p_item_id
       AND instance.tenant_id = app.current_tenant_id()
       AND app.notification_recipient_has_access(
             instance.tenant_id, app.current_actor_id(), instance.client_id)
  )
$function$;
