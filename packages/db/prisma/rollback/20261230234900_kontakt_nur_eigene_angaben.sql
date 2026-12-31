-- Rücknahme von 20261230234900_kontakt_nur_eigene_angaben: Ein Kontakt ändert danach wieder jede
-- Spalte seiner Zeilen und legt Zeilen mit Angaben der Kanzlei an.
-- Die neuen Funktionen der Policies bleiben: Mit ihnen gingen auch die Rechte verloren, die spätere
-- Migrationen darauf vergeben. Ohne Policy und Trigger ruft sie niemand auf.
BEGIN;

DROP TRIGGER _kontakt_spalten ON public.appointment_request;
DROP TRIGGER _kontakt_spalten ON public.bwa_plan;
DROP TRIGGER _kontakt_spalten ON public.client_assistance_case;
DROP TRIGGER _kontakt_spalten ON public.client_interaction;
DROP TRIGGER _kontakt_spalten ON public.document;
DROP TRIGGER _kontakt_spalten ON public.form_submission;
DROP TRIGGER _kontakt_spalten ON public.payroll_employee_invite;
DROP TRIGGER _kontakt_spalten ON public.payroll_intake;
DROP TRIGGER _kontakt_spalten ON public.request;
DROP TRIGGER _kontakt_spalten ON public.tcms_document_reference;
DROP TRIGGER _kontakt_spalten ON public.tcms_portal_report;

DROP TRIGGER _kontakt_angaben ON public.appointment_request;
DROP TRIGGER _kontakt_angaben ON public.bwa_plan;
DROP TRIGGER _kontakt_angaben ON public.client_assistance_case;
DROP TRIGGER _kontakt_angaben ON public.client_assistance_output;
DROP TRIGGER _kontakt_angaben ON public.client_assistance_revision;
DROP TRIGGER _eintragszeit ON public.client_consent;
DROP TRIGGER _kontakt_angaben ON public.client_contact;
DROP TRIGGER _kontakt_angaben ON public.client_master_change_request;
DROP TRIGGER _kontakt_angaben ON public.document;
DROP TRIGGER _kontakt_angaben ON public.document_version;
DROP TRIGGER _kontakt_angaben ON public.fibu_document_reference;
DROP TRIGGER _kontakt_angaben ON public.form_submission;
DROP TRIGGER _kontakt_angaben ON public.payroll_attachment;
DROP TRIGGER _kontakt_angaben ON public.payroll_employee_invite;
DROP TRIGGER _kontakt_angaben ON public.payroll_intake;
DROP TRIGGER _kontakt_angaben ON public.portal_inbox_attachment;
DROP TRIGGER _kontakt_angaben ON public.portal_inbox_message;
DROP TRIGGER _kontakt_angaben ON public.portal_inbox_thread;
DROP TRIGGER _kontakt_angaben ON public.portal_inbox_upload_batch;
DROP TRIGGER _kontakt_angaben ON public.request;
DROP TRIGGER _kontakt_angaben ON public.request_response;
DROP TRIGGER _kontakt_angaben ON public.tcms_document_reference;
DROP TRIGGER _kontakt_angaben ON public.tcms_portal_report;
DROP FUNCTION app.guard_kontakt_angaben();
DROP FUNCTION app.set_client_consent_time();

ALTER POLICY payroll_attachment_employer_insert ON public.payroll_attachment
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[])
    AND audience = 'EMPLOYER'
    AND uploaded_by = (SELECT app.current_actor_id())
  );

ALTER POLICY portal_inbox_attachment_contact_insert ON public.portal_inbox_attachment
  WITH CHECK (
    batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[])
    AND client_id = (SELECT app.contact_inbox_client_id())
  );

ALTER POLICY document_contact_insert ON public.document
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND NOT requires_payroll_access
    AND (shared_with_client_at IS NOT NULL OR form_submission_id IS NOT NULL
      OR origin = 'PORTAL_ASSISTANCE')
  );

ALTER POLICY document_contact_update ON public.document
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND NOT requires_payroll_access
    AND (form_submission_id IS NOT NULL OR origin = 'PORTAL_ASSISTANCE')
  );

ALTER POLICY document_version_contact_insert ON public.document_version
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.document parent WHERE parent.id = document_version.document_id)
    AND created_by_id = (SELECT app.current_actor_id())
  );

ALTER POLICY form_submission_contact_update ON public.form_submission
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

ALTER POLICY request_contact_update ON public.request
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

ALTER POLICY tax_notice_contact_select ON public.tax_notice
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

ALTER POLICY appointment_request_contact_insert ON public.appointment_request
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by_contact = (SELECT app.current_actor_id())
    AND status = 'PENDING'
    AND accepted_slot IS NULL
    AND accepted_appointment_id IS NULL
    AND rejection_reason IS NULL
    AND decided_by_staff IS NULL
  );

ALTER POLICY client_assistance_case_contact_insert ON public.client_assistance_case
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

ALTER POLICY client_consent_contact_insert ON public.client_consent
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND signed_by_contact = (SELECT app.current_actor_id())
  );

ALTER POLICY client_master_change_request_contact_insert ON public.client_master_change_request
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND contact_id = (SELECT app.current_actor_id())
    AND status = 'PENDING'
  );

ALTER POLICY fibu_document_reference_contact_insert ON public.fibu_document_reference
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by = (SELECT app.current_actor_id())
  );

ALTER POLICY tcms_document_reference_contact_insert ON public.tcms_document_reference
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by = (SELECT app.current_actor_id())
  );

ALTER POLICY tcms_document_reference_contact_update ON public.tcms_document_reference
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

ALTER POLICY portal_inbox_read_contact_insert ON public.portal_inbox_read
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_inbox_client_id())
    AND contact_id = (SELECT app.current_actor_id())
  );

ALTER POLICY portal_inbox_read_contact_update ON public.portal_inbox_read
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_inbox_client_id())
    AND contact_id = (SELECT app.current_actor_id())
  );

COMMIT;
