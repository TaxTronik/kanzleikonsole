CREATE POLICY tcms_document_reference_contact_insert ON public.tcms_document_reference
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (created_by = ( SELECT app.current_actor_id() AS current_actor_id)) AND (num_nonnulls(tcms_evidence_id, tcms_event_id, released_at, released_by, release_reason) = 0)));
