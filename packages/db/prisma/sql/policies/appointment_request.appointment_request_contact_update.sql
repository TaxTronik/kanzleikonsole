CREATE POLICY appointment_request_contact_update ON public.appointment_request
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (status = 'PENDING'::public.appointment_request_status)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND (status = 'CANCELLED'::public.appointment_request_status) AND (accepted_slot IS NULL) AND (accepted_appointment_id IS NULL) AND (rejection_reason IS NULL) AND (decided_by_staff IS NULL)));
