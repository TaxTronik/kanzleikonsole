CREATE POLICY workflow_step_select ON public.workflow_step
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.workflow_template eltern
  WHERE ((eltern.id = workflow_step.template_id) AND (eltern.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))));
