CREATE POLICY portal_inbox_attachment_contact_insert ON public.portal_inbox_attachment
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((batch_id = ANY (( SELECT app.contact_open_batch_ids() AS contact_open_batch_ids)::uuid[])) AND (client_id = ( SELECT app.contact_inbox_client_id() AS contact_inbox_client_id)) AND app.kontakt_speicherort_frei('general'::text, storage_key) AND (storage_bucket = 'general'::text)));
