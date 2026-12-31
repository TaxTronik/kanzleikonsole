CREATE POLICY document_contact_update ON public.document
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (NOT requires_payroll_access) AND (EXISTS ( SELECT 1
   FROM public.form_submission formular
  WHERE ((formular.id = document.form_submission_id) AND (formular.status = ANY (ARRAY['PENDING'::public.form_submission_status, 'DRAFT'::public.form_submission_status])))))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (NOT requires_payroll_access) AND ((form_submission_id IS NOT NULL) OR (origin = 'PORTAL_ASSISTANCE'::public."DocumentOrigin"))));
