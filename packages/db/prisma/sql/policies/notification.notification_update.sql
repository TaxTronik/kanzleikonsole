CREATE POLICY notification_update ON public.notification
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    WHEN 'STAFF'::text THEN (( SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id()) AS notification_staff_actor_is_active) AND ((staff_id IS NULL) OR (staff_id = app.current_actor_id())) AND (((client_id IS NULL) AND app.notification_neutral_scope_is_valid(tenant_id, resource_type, resource_id)) OR (app.notification_resource_matches_client(tenant_id, resource_type, resource_id, client_id) AND app.notification_staff_can_access_client(tenant_id, app.current_actor_id(), client_id))))
    ELSE false
END))
  WITH CHECK (((tenant_id = app.current_tenant_id()) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    WHEN 'STAFF'::text THEN (( SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id()) AS notification_staff_actor_is_active) AND ((staff_id IS NULL) OR (staff_id = app.current_actor_id())) AND (((client_id IS NULL) AND app.notification_neutral_scope_is_valid(tenant_id, resource_type, resource_id)) OR (app.notification_resource_matches_client(tenant_id, resource_type, resource_id, client_id) AND app.notification_staff_can_access_client(tenant_id, app.current_actor_id(), client_id))))
    ELSE false
END));
