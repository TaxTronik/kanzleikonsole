CREATE POLICY portal_inbox_attachment_contact_update ON public.portal_inbox_attachment
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING ((batch_id = ANY (( SELECT app.contact_open_batch_ids() AS contact_open_batch_ids)::uuid[])))
  WITH CHECK (((batch_id = ANY (( SELECT app.contact_open_batch_ids() AS contact_open_batch_ids)::uuid[])) AND (client_id = ( SELECT app.contact_inbox_client_id() AS contact_inbox_client_id))));
