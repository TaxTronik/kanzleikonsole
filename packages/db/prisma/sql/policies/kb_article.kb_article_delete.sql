CREATE POLICY kb_article_delete ON public.kb_article
  AS PERMISSIVE
  FOR DELETE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
