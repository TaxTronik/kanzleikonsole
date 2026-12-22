CREATE POLICY notification_read_self_insert ON public.notification_read
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'STAFF'::text) AND (staff_id = app.current_actor_id()) AND (EXISTS ( SELECT 1
   FROM public.notification shared
  WHERE ((shared.id = notification_read.notification_id) AND (shared.tenant_id = app.current_tenant_id()) AND (shared.staff_id IS NULL))))));
