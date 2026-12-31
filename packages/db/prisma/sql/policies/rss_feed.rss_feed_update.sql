CREATE POLICY rss_feed_update ON public.rss_feed
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (staff_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (staff_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
