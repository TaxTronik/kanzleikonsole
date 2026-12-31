CREATE POLICY portal_inbox_read_contact_insert ON public.portal_inbox_read
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_inbox_client_id() AS contact_inbox_client_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (last_read_at <= app.contact_thread_last_message_at(thread_id))));
