CREATE POLICY portal_inbox_attachment_contact_select ON public.portal_inbox_attachment
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((batch_id = ANY (( SELECT app.contact_open_batch_ids() AS contact_open_batch_ids)::uuid[])) OR ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_inbox_client_id() AS contact_inbox_client_id)) AND (message_id IS NOT NULL) AND (scan_status = 'CLEAN'::public.portal_inbox_attachment_scan_status) AND (decision = ANY (ARRAY['PENDING_REVIEW'::public.portal_inbox_attachment_decision, 'ACCEPTED'::public.portal_inbox_attachment_decision])) AND app.portal_inbox_consumed_batch(batch_id, tenant_id, client_id))));
