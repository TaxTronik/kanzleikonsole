CREATE POLICY audit_verify_checkpoint_select ON public.audit_verify_checkpoint
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
