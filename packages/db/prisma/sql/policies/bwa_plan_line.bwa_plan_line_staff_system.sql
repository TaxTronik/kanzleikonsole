CREATE POLICY bwa_plan_line_staff_system ON public.bwa_plan_line
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.bwa_plan parent
  WHERE (parent.id = bwa_plan_line.plan_id)))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.bwa_plan parent
  WHERE (parent.id = bwa_plan_line.plan_id)))));
