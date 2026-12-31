CREATE POLICY client_master_change_request_contact_insert ON public.client_master_change_request
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (status = 'PENDING'::public.client_master_change_status) AND (num_nonnulls(decided_at, decided_by, decision_note) = 0)));
