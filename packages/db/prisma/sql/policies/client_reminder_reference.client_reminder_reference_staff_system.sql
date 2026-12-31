CREATE POLICY client_reminder_reference_staff_system ON public.client_reminder_reference
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.client_reminder source
  WHERE (source.id = client_reminder_reference.source_reminder_id))) AND (EXISTS ( SELECT 1
   FROM public.client_reminder target
  WHERE (target.id = client_reminder_reference.target_reminder_id)))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.client_reminder source
  WHERE (source.id = client_reminder_reference.source_reminder_id))) AND (EXISTS ( SELECT 1
   FROM public.client_reminder target
  WHERE (target.id = client_reminder_reference.target_reminder_id)))));
