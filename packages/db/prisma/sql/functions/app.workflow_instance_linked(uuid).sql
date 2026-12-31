CREATE OR REPLACE FUNCTION app.workflow_instance_linked(p_instance_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.workflow_item item
      JOIN public.workflow_dependency dependency
        ON item.id IN (dependency.predecessor_item_id, dependency.successor_item_id)
     WHERE item.instance_id = p_instance_id
       AND app.workflow_step_accessible(item.id)
  )
$function$;
