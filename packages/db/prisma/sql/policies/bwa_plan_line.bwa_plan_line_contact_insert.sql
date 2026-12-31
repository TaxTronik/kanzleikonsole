CREATE POLICY bwa_plan_line_contact_insert ON public.bwa_plan_line
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'CLIENT_CONTACT'::text) AND (axis = ANY (ARRAY['REVENUE'::text, 'OTHER_INCOME'::text, 'PERSONNEL'::text, 'MATERIAL'::text, 'DEPRECIATION'::text, 'OTHER_COSTS'::text, 'TAXES'::text])) AND (EXISTS ( SELECT 1
   FROM public.bwa_plan parent
  WHERE ((parent.id = bwa_plan_line.plan_id) AND (parent.created_by_type = 'CLIENT_CONTACT'::text))))));
