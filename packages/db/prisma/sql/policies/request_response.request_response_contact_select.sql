CREATE POLICY request_response_contact_select ON public.request_response
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = 'CLIENT_CONTACT'::text) AND (EXISTS ( SELECT 1
   FROM public.request parent
  WHERE (parent.id = request_response.request_id)))));
