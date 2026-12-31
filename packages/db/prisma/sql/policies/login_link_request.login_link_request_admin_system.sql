CREATE POLICY login_link_request_admin_system ON public.login_link_request
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.client_scope() AS client_scope) = 'ALL'::text)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.client_scope() AS client_scope) = 'ALL'::text)));
