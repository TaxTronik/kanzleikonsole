CREATE OR REPLACE FUNCTION app.workflow_dependency_list()
 RETURNS TABLE(dependency_id uuid, predecessor_item_id uuid, successor_item_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT dependency.id, dependency.predecessor_item_id, dependency.successor_item_id
    FROM public.workflow_dependency dependency
   WHERE dependency.tenant_id = app.current_tenant_id()
     AND app.workflow_step_accessible(dependency.successor_item_id)
   ORDER BY dependency.created_at DESC, dependency.id
$function$;
