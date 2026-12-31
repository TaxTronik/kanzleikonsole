CREATE POLICY appointment_request_contact_insert ON public.appointment_request
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (created_by_contact = ( SELECT app.current_actor_id() AS current_actor_id)) AND (status = 'PENDING'::public.appointment_request_status) AND (num_nonnulls(accepted_slot, accepted_appointment_id, rejection_reason, decided_by_staff, decided_at) = 0)));
