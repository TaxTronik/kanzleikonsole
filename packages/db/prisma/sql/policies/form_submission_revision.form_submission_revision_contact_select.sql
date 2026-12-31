CREATE POLICY form_submission_revision_contact_select ON public.form_submission_revision
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'CLIENT_CONTACT'::text) AND (EXISTS ( SELECT 1
   FROM public.form_submission submission
  WHERE (submission.id = form_submission_revision.submission_id)))));
