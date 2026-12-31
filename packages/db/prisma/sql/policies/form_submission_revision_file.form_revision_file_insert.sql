CREATE POLICY form_revision_file_insert ON public.form_submission_revision_file
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN (EXISTS ( SELECT 1
       FROM public.form_submission_revision r
      WHERE (r.id = form_submission_revision_file.revision_id)))
    ELSE false
END);
