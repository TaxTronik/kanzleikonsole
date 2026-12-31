CREATE POLICY notification_portal_inbox_permission ON public.notification
  AS RESTRICTIVE
  FOR ALL
  TO taxtronik_app
  USING (((kind <> 'PORTAL_INBOX_ACTIVITY'::public.notification_kind) OR
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE ((staff_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (client_id IS NOT NULL) AND ( SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text) AS staff_has_permission) AND
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        ELSE false
    END)
END))
  WITH CHECK (((kind <> 'PORTAL_INBOX_ACTIVITY'::public.notification_kind) OR
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE ((client_id IS NOT NULL) AND ( SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text) AS staff_has_permission) AND
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        ELSE false
    END AND (EXISTS ( SELECT 1
       FROM public.client existing
      WHERE (existing.id = notification.client_id))))
END));
