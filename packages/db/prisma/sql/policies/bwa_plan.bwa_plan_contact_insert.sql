CREATE POLICY bwa_plan_contact_insert ON public.bwa_plan
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (created_by_type = 'CLIENT_CONTACT'::text) AND (created_by = ( SELECT app.current_actor_id() AS current_actor_id)) AND (updated_by_type = 'CLIENT_CONTACT'::text) AND (updated_by = ( SELECT app.current_actor_id() AS current_actor_id))));
