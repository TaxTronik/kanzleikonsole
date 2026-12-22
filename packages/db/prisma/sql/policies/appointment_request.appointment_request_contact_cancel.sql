CREATE POLICY appointment_request_contact_cancel ON public.appointment_request
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'CLIENT_CONTACT'::text) AND (status = 'PENDING'::public.appointment_request_status) AND (EXISTS ( SELECT 1
   FROM public.client_contact contact
  WHERE ((contact.id = app.current_actor_id()) AND (contact.tenant_id = appointment_request.tenant_id) AND (contact.client_id = appointment_request.client_id) AND contact.active)))))
  WITH CHECK (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'CLIENT_CONTACT'::text) AND (status = 'CANCELLED'::public.appointment_request_status) AND (accepted_slot IS NULL) AND (accepted_appointment_id IS NULL) AND (rejection_reason IS NULL) AND (decided_by_staff IS NULL) AND (EXISTS ( SELECT 1
   FROM public.client_contact contact
  WHERE ((contact.id = app.current_actor_id()) AND (contact.tenant_id = appointment_request.tenant_id) AND (contact.client_id = appointment_request.client_id) AND contact.active)))));
