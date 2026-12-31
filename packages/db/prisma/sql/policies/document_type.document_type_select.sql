CREATE POLICY document_type_select ON public.document_type
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
