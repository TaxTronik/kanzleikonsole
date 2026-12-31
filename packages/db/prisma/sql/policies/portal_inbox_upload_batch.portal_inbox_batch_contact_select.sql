CREATE POLICY portal_inbox_batch_contact_select ON public.portal_inbox_upload_batch
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_inbox_client_id() AS contact_inbox_client_id)) AND (created_by_contact_id = ( SELECT app.current_actor_id() AS current_actor_id))));
