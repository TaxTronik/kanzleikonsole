CREATE POLICY assistance_output_scope ON public.client_assistance_output
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'CLIENT_CONTACT'::text])) AND (EXISTS ( SELECT 1
   FROM public.client_assistance_revision r
  WHERE (r.id = client_assistance_output.revision_id)))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'CLIENT_CONTACT'::text])) AND (EXISTS ( SELECT 1
   FROM public.client_assistance_revision r
  WHERE (r.id = client_assistance_output.revision_id)))));
