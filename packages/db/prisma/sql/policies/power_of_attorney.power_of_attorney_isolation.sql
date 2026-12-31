CREATE POLICY power_of_attorney_isolation ON public.power_of_attorney
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));
