CREATE POLICY kb_attachment_select ON public.kb_attachment
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
