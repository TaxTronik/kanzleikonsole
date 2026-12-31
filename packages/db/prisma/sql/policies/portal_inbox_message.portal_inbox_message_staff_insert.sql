CREATE POLICY portal_inbox_message_staff_insert ON public.portal_inbox_message
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((author_type = 'STAFF'::public.portal_inbox_author_type) AND (author_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ( SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text) AS staff_has_permission) AND
CASE ( SELECT app.client_scope() AS client_scope)
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
    ELSE false
END AND (EXISTS ( SELECT 1
   FROM public.client existing
  WHERE (existing.id = portal_inbox_message.client_id)))));
