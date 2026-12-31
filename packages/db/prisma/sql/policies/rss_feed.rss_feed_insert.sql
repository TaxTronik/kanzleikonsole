CREATE POLICY rss_feed_insert ON public.rss_feed
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND ((staff_id = ( SELECT app.current_actor_id() AS current_actor_id)) OR ((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text))) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
