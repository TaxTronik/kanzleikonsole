CREATE POLICY elster_privacy_acknowledgement_self ON public.elster_privacy_acknowledgement
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'STAFF'::text) AND (staff_user_id = app.current_actor_id())))
  WITH CHECK (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'STAFF'::text) AND (staff_user_id = app.current_actor_id())));
