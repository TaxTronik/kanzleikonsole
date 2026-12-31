CREATE POLICY tcms_document_reference_contact_update ON public.tcms_document_reference
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (released_at IS NULL)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND ((released_at IS NULL) OR (released_by = ( SELECT app.current_actor_id() AS current_actor_id)))));
