CREATE POLICY staff_step_up_grant_self ON public.staff_step_up_grant
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'STAFF'::text) AND (staff_user_id = app.current_actor_id())))
  WITH CHECK (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'STAFF'::text) AND (staff_user_id = app.current_actor_id())));
