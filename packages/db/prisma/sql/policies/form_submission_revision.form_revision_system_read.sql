CREATE POLICY form_revision_system_read ON public.form_submission_revision
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'SYSTEM'::text)));
