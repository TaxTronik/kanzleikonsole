CREATE POLICY gwg_beneficial_owner_staff_system ON public.gwg_beneficial_owner
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.gwg_check parent
  WHERE (parent.id = gwg_beneficial_owner.gwg_check_id)))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.gwg_check parent
  WHERE (parent.id = gwg_beneficial_owner.gwg_check_id)))));
