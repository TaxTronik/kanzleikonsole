CREATE POLICY workflow_instance_member_staff_system ON public.workflow_instance_member
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.workflow_instance parent
  WHERE (parent.id = workflow_instance_member.instance_id)))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.workflow_instance parent
  WHERE (parent.id = workflow_instance_member.instance_id)))));
