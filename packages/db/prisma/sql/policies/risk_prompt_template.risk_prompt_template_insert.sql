CREATE POLICY risk_prompt_template_insert ON public.risk_prompt_template
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (created_by_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
