CREATE POLICY portal_inbox_batch_contact_update ON public.portal_inbox_upload_batch
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_inbox_client_id() AS contact_inbox_client_id)) AND (created_by_contact_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (status = 'OPEN'::public.portal_inbox_upload_batch_status)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_inbox_client_id() AS contact_inbox_client_id)) AND (created_by_contact_id = ( SELECT app.current_actor_id() AS current_actor_id))));
