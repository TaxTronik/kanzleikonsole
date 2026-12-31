CREATE POLICY appointment_request_contact_insert ON public.appointment_request
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_client_id() AS contact_client_id)) AND (created_by_contact = ( SELECT app.current_actor_id() AS current_actor_id)) AND (status = 'PENDING'::public.appointment_request_status) AND (accepted_slot IS NULL) AND (accepted_appointment_id IS NULL) AND (rejection_reason IS NULL) AND (decided_by_staff IS NULL)));
