CREATE POLICY n8n_webhook_endpoint_isolation ON public.n8n_webhook_endpoint
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
