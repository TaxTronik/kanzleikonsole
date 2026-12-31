-- Rücknahme von Migration 20261229100200_mandantengrenze_dokumente: stellt die Policies
-- auf den Stand davor. Daten, Funktionen und Trigger bleiben unberührt.
-- Anwendung: docs/operations/disaster-recovery.md, Abschnitt 9.3.
BEGIN;

-- document
DROP POLICY document_staff_system ON public.document;
DROP POLICY document_contact_select ON public.document;
DROP POLICY document_contact_insert ON public.document;
DROP POLICY document_contact_update ON public.document;
CREATE POLICY document_isolation ON public.document
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- document_version
DROP POLICY document_version_staff_system ON public.document_version;
DROP POLICY document_version_contact_select ON public.document_version;
DROP POLICY document_version_contact_insert ON public.document_version;
CREATE POLICY document_version_isolation ON public.document_version
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM document d
  WHERE ((d.id = document_version.document_id) AND (d.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM document d
  WHERE ((d.id = document_version.document_id) AND (d.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- document_folder
DROP POLICY document_folder_staff_system ON public.document_folder;
CREATE POLICY document_folder_isolation ON public.document_folder
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- fibu_document_reference
DROP POLICY fibu_document_reference_staff_system ON public.fibu_document_reference;
DROP POLICY fibu_document_reference_contact_select ON public.fibu_document_reference;
DROP POLICY fibu_document_reference_contact_insert ON public.fibu_document_reference;
CREATE POLICY fibu_document_reference_isolation ON public.fibu_document_reference
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- tcms_document_reference
DROP POLICY tcms_document_reference_staff_system ON public.tcms_document_reference;
DROP POLICY tcms_document_reference_contact_select ON public.tcms_document_reference;
DROP POLICY tcms_document_reference_contact_insert ON public.tcms_document_reference;
DROP POLICY tcms_document_reference_contact_update ON public.tcms_document_reference;
CREATE POLICY tcms_document_reference_isolation ON public.tcms_document_reference
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- tcms_portal_report
DROP POLICY tcms_portal_report_staff_system ON public.tcms_portal_report;
DROP POLICY tcms_portal_report_contact_select ON public.tcms_portal_report;
DROP POLICY tcms_portal_report_contact_insert ON public.tcms_portal_report;
DROP POLICY tcms_portal_report_contact_update ON public.tcms_portal_report;
CREATE POLICY tcms_portal_report_isolation ON public.tcms_portal_report
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- inbound_attachment
DROP POLICY inbound_attachment_access ON public.inbound_attachment;
CREATE POLICY inbound_attachment_access ON public.inbound_attachment
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM inbound_message m
  WHERE (m.id = inbound_attachment.message_id))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM inbound_message m
  WHERE (m.id = inbound_attachment.message_id))));

-- portal_inbox_attachment
DROP POLICY portal_inbox_attachment_contact_insert ON public.portal_inbox_attachment;
DROP POLICY portal_inbox_attachment_contact_update ON public.portal_inbox_attachment;
CREATE POLICY portal_inbox_attachment_contact_insert ON public.portal_inbox_attachment
  AS PERMISSIVE
  FOR INSERT
  WITH CHECK ((batch_id = ANY (( SELECT app.contact_open_batch_ids() AS contact_open_batch_ids)::uuid[])));
CREATE POLICY portal_inbox_attachment_contact_update ON public.portal_inbox_attachment
  AS PERMISSIVE
  FOR UPDATE
  USING ((batch_id = ANY (( SELECT app.contact_open_batch_ids() AS contact_open_batch_ids)::uuid[])))
  WITH CHECK ((batch_id = ANY (( SELECT app.contact_open_batch_ids() AS contact_open_batch_ids)::uuid[])));

COMMIT;
