CREATE POLICY client_contact_select ON public.client
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (id = ( SELECT app.contact_open_client_id() AS contact_open_client_id))));
