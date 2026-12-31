CREATE POLICY client_master_change_request_contact_select ON public.client_master_change_request
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id))));
