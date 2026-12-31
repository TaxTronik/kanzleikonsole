CREATE POLICY interaction_contact_reply ON public.client_interaction
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (client_id = ( SELECT app.contact_client_id() AS contact_client_id))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id))));
