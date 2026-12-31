CREATE POLICY kb_attachment_insert ON public.kb_attachment
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
