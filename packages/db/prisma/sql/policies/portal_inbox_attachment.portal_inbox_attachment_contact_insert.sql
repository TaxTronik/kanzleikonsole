CREATE POLICY portal_inbox_attachment_contact_insert ON public.portal_inbox_attachment
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK ((batch_id = ANY (( SELECT app.contact_open_batch_ids() AS contact_open_batch_ids)::uuid[])));
