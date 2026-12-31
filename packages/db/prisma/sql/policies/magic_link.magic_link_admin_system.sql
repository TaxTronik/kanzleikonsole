CREATE POLICY magic_link_admin_system ON public.magic_link
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.client_scope() AS client_scope) = 'ALL'::text)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.client_scope() AS client_scope) = 'ALL'::text)));
