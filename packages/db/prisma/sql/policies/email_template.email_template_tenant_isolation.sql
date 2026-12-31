CREATE POLICY email_template_tenant_isolation ON public.email_template
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));
