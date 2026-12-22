CREATE POLICY appointment_contact_select ON public.appointment
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'CLIENT_CONTACT'::text) AND (kind = 'CLIENT_MEETING'::public.appointment_kind) AND (EXISTS ( SELECT 1
   FROM public.client_contact contact
  WHERE ((contact.id = app.current_actor_id()) AND (contact.tenant_id = appointment.tenant_id) AND (contact.client_id = appointment.client_id) AND contact.active)))));
