CREATE POLICY kb_attachment_update ON public.kb_attachment
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
