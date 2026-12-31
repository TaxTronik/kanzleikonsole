CREATE POLICY client_responsibility_admin_delete ON public.client_responsibility
  AS PERMISSIVE
  FOR DELETE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.client_scope() AS client_scope) = 'ALL'::text)));
