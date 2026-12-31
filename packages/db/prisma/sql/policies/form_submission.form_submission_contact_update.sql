CREATE POLICY form_submission_contact_update ON public.form_submission
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (status = ANY (ARRAY['PENDING'::public.form_submission_status, 'DRAFT'::public.form_submission_status]))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND ((status = ANY (ARRAY['PENDING'::public.form_submission_status, 'DRAFT'::public.form_submission_status])) OR ((status = 'SUBMITTED'::public.form_submission_status) AND (submitted_by_contact = ( SELECT app.current_actor_id() AS current_actor_id))))));
