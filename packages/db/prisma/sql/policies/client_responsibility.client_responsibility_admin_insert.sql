CREATE POLICY client_responsibility_admin_insert ON public.client_responsibility
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.client_scope() AS client_scope) = 'ALL'::text)));
