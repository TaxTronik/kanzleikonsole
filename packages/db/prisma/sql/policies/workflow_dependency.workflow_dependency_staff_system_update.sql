CREATE POLICY workflow_dependency_staff_system_update ON public.workflow_dependency
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.workflow_item predecessor
  WHERE (predecessor.id = workflow_dependency.predecessor_item_id))) AND (EXISTS ( SELECT 1
   FROM public.workflow_item successor
  WHERE (successor.id = workflow_dependency.successor_item_id)))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.workflow_item predecessor
  WHERE (predecessor.id = workflow_dependency.predecessor_item_id))) AND (EXISTS ( SELECT 1
   FROM public.workflow_item successor
  WHERE (successor.id = workflow_dependency.successor_item_id)))));
