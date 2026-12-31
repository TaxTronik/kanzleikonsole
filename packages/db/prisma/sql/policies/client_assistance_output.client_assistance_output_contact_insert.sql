CREATE POLICY client_assistance_output_contact_insert ON public.client_assistance_output
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'CLIENT_CONTACT'::text) AND (EXISTS ( SELECT 1
   FROM public.client_assistance_revision revision
  WHERE (revision.id = client_assistance_output.revision_id)))));
