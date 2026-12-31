CREATE POLICY request_response_contact_insert ON public.request_response
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'CLIENT_CONTACT'::text) AND (EXISTS ( SELECT 1
   FROM public.request parent
  WHERE (parent.id = request_response.request_id))) AND (author_type = 'CLIENT_CONTACT'::public.request_response_author) AND (author_id = ( SELECT app.current_actor_id() AS current_actor_id))));
