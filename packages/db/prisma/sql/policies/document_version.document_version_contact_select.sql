CREATE POLICY document_version_contact_select ON public.document_version
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = 'CLIENT_CONTACT'::text) AND (EXISTS ( SELECT 1
   FROM public.document parent
  WHERE (parent.id = document_version.document_id)))));
