CREATE POLICY portal_inbox_attachment_contact_select ON public.portal_inbox_attachment
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((batch_id = ANY (( SELECT app.contact_open_batch_ids() AS contact_open_batch_ids)::uuid[])) OR (id IN ( SELECT app.contact_submitted_attachment_ids() AS contact_submitted_attachment_ids))));
