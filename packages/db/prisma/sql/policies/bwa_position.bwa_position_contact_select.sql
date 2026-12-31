CREATE POLICY bwa_position_contact_select ON public.bwa_position
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = 'CLIENT_CONTACT'::text) AND (EXISTS ( SELECT 1
   FROM public.bwa_period parent
  WHERE (parent.id = bwa_position.period_id)))));
