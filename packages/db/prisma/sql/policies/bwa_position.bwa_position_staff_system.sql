CREATE POLICY bwa_position_staff_system ON public.bwa_position
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.bwa_period parent
  WHERE (parent.id = bwa_position.period_id)))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.bwa_period parent
  WHERE (parent.id = bwa_position.period_id)))));
