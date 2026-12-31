CREATE POLICY notification_read_self_select ON public.notification_read
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (staff_id = ( SELECT app.current_actor_id() AS current_actor_id))));
