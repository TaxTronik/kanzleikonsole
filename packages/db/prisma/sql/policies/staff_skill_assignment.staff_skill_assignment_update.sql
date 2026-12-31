CREATE POLICY staff_skill_assignment_update ON public.staff_skill_assignment
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.staff_user eltern
  WHERE ((eltern.id = staff_skill_assignment.staff_id) AND (eltern.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))))
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM public.staff_user eltern
  WHERE ((eltern.id = staff_skill_assignment.staff_id) AND (eltern.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))));
