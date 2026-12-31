CREATE POLICY portal_inbox_message_contact_insert ON public.portal_inbox_message
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((author_type = 'CLIENT_CONTACT'::public.portal_inbox_author_type) AND (author_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_inbox_client_id() AS contact_inbox_client_id))));
