CREATE POLICY rss_feed_select ON public.rss_feed
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND ((staff_id = ( SELECT app.current_actor_id() AS current_actor_id)) OR (( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
