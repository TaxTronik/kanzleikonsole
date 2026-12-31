CREATE POLICY client_assistance_case_contact_insert ON public.client_assistance_case
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (num_nonnulls(reviewed_by_staff, review_note) = 0)));
