CREATE POLICY mandate_structure_version_isolation ON public.mandate_structure_version
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));
