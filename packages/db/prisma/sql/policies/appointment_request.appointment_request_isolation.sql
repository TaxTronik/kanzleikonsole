CREATE POLICY appointment_request_isolation ON public.appointment_request
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'::text)))
  WITH CHECK (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'::text)));
