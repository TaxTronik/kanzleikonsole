CREATE POLICY bwa_plan_line_contact_select ON public.bwa_plan_line
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = 'CLIENT_CONTACT'::text) AND (EXISTS ( SELECT 1
   FROM public.bwa_plan parent
  WHERE (parent.id = bwa_plan_line.plan_id)))));
