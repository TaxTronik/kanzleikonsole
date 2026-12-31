CREATE POLICY document_contact_select ON public.document
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (NOT requires_payroll_access) AND ((shared_with_client_at IS NOT NULL) OR (form_submission_id IS NOT NULL) OR (origin = 'PORTAL_ASSISTANCE'::public."DocumentOrigin"))));
