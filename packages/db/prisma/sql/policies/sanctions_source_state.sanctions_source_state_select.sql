CREATE POLICY sanctions_source_state_select ON public.sanctions_source_state
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    WHEN 'STAFF'::text THEN ( SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id()) AS notification_staff_actor_is_active)
    ELSE false
END));
