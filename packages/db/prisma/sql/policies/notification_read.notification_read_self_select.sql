CREATE POLICY notification_read_self_select ON public.notification_read
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'STAFF'::text) AND (staff_id = app.current_actor_id())));
