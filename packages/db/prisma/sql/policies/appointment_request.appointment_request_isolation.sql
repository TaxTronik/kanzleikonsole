CREATE POLICY appointment_request_isolation ON public.appointment_request
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) IS DISTINCT FROM 'CLIENT_CONTACT'::text)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) IS DISTINCT FROM 'CLIENT_CONTACT'::text)));
