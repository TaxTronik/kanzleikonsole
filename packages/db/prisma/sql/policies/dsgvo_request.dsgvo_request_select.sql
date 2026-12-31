CREATE POLICY dsgvo_request_select ON public.dsgvo_request
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
