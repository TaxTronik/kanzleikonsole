CREATE POLICY form_revision_file_read ON public.form_submission_revision_file
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN (EXISTS ( SELECT 1
       FROM public.form_submission_revision r
      WHERE (r.id = form_submission_revision_file.revision_id)))
    WHEN 'CLIENT_CONTACT'::text THEN (EXISTS ( SELECT 1
       FROM public.form_submission_revision r
      WHERE (r.id = form_submission_revision_file.revision_id)))
    ELSE false
END);
