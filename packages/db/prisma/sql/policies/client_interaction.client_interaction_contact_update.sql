CREATE POLICY client_interaction_contact_update ON public.client_interaction
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id))));
