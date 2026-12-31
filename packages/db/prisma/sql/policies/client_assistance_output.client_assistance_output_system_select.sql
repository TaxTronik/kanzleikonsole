CREATE POLICY client_assistance_output_system_select ON public.client_assistance_output
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (EXISTS ( SELECT 1
   FROM public.client_assistance_revision revision
  WHERE (revision.id = client_assistance_output.revision_id)))));
