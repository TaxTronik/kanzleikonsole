CREATE POLICY risk_prompt_template_delete ON public.risk_prompt_template
  AS PERMISSIVE
  FOR DELETE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND ((created_by_id = ( SELECT app.current_actor_id() AS current_actor_id)) OR ((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text))) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
