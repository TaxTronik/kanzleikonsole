CREATE POLICY campaign_staff ON public.year_end_campaign
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN ( SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id()) AS notification_staff_actor_is_active)
    ELSE false
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN ( SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id()) AS notification_staff_actor_is_active)
    ELSE false
END));
