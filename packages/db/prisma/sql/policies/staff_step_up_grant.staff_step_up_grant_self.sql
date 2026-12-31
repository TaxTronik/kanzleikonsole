CREATE POLICY staff_step_up_grant_self ON public.staff_step_up_grant
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (staff_user_id = ( SELECT app.current_actor_id() AS current_actor_id))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (staff_user_id = ( SELECT app.current_actor_id() AS current_actor_id))));
