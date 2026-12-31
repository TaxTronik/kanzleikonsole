CREATE POLICY workflow_instance_isolation ON public.workflow_instance
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));
