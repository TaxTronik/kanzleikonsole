CREATE POLICY request_template_update ON public.request_template
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
