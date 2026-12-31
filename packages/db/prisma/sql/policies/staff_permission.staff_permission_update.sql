CREATE POLICY staff_permission_update ON public.staff_permission
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = staff_permission.staff_user_id) AND (su.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))))
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (staff_user_id <> ( SELECT app.current_actor_id() AS current_actor_id)) AND (EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = staff_permission.staff_user_id) AND (su.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))));
