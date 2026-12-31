CREATE OR REPLACE FUNCTION app.workflow_step_label(p_item_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT app.workflow_step_label_text(p_item_id)
   WHERE app.current_actor_type() = 'SYSTEM'
      OR app.workflow_step_accessible(p_item_id)
      OR EXISTS (
        SELECT 1 FROM public.workflow_dependency dependency
         WHERE dependency.predecessor_item_id = p_item_id
           AND app.workflow_step_accessible(dependency.successor_item_id)
      )
$function$;
