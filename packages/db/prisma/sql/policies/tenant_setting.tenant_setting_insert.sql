CREATE POLICY tenant_setting_insert ON public.tenant_setting
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK ((((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) OR ((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (key = ('tax-news.last-fetch-at.'::text || ( SELECT app.current_actor_id() AS current_actor_id))))) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
