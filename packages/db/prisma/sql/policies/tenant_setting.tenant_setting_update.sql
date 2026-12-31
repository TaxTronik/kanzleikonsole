CREATE POLICY tenant_setting_update ON public.tenant_setting
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK ((((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) OR ((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (key = ('tax-news.last-fetch-at.'::text || ( SELECT app.current_actor_id() AS current_actor_id))))) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
