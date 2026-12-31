CREATE POLICY workflow_step_insert ON public.workflow_step
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM public.workflow_template eltern
  WHERE ((eltern.id = workflow_step.template_id) AND (eltern.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))));
