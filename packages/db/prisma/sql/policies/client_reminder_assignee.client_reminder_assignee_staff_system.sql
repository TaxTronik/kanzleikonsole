CREATE POLICY client_reminder_assignee_staff_system ON public.client_reminder_assignee
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.client_reminder parent
  WHERE (parent.id = client_reminder_assignee.reminder_id)))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.client_reminder parent
  WHERE (parent.id = client_reminder_assignee.reminder_id)))));
