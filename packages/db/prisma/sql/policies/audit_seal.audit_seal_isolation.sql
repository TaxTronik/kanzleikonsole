CREATE POLICY audit_seal_isolation ON public.audit_seal
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
