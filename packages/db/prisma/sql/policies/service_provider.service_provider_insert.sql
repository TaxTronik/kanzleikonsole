CREATE POLICY service_provider_insert ON public.service_provider
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
