CREATE POLICY client_consent_contact_insert ON public.client_consent
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (signed_by_contact = ( SELECT app.current_actor_id() AS current_actor_id)) AND (signed_by_name = ( SELECT app.contact_full_name() AS contact_full_name)) AND (source = 'PORTAL'::text) AND (created_by IS NULL)));
