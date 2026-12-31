CREATE POLICY document_contact_insert ON public.document
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (NOT requires_payroll_access) AND (shared_with_client_at IS NOT NULL) AND (retention_until IS NULL) AND
CASE origin
    WHEN 'PORTAL_UPLOAD'::public."DocumentOrigin" THEN ((classification = 'GENERAL'::public.document_classification) OR ((classification = 'GOBD_INVOICE'::public.document_classification) AND (form_submission_id IS NULL)))
    WHEN 'PORTAL_ASSISTANCE'::public."DocumentOrigin" THEN ((form_submission_id IS NULL) AND (classification = ANY (ARRAY['GOBD_TAX'::public.document_classification, 'GOBD_INVOICE'::public.document_classification])))
    ELSE false
END AND ((form_submission_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.form_submission formular
  WHERE ((formular.id = document.form_submission_id) AND (formular.status = ANY (ARRAY['PENDING'::public.form_submission_status, 'DRAFT'::public.form_submission_status])))))) AND (num_nonnulls(owner_staff_id, shared_by_staff, acknowledged_at, acknowledged_by_staff, deleted_at, deleted_by_staff, delete_reason, workflow_item_id, analysis_id, reminder_id, folder_id, gwg_onboarding_invite_id, gwg_destruction_requested_at, gwg_destruction_requested_by, gwg_destruction_error, gwg_destroyed_at) = 0) AND (NOT has_mandate_artifact)));
