CREATE POLICY client_reminder_staff_system ON public.client_reminder
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE
    WHEN (client_id IS NULL) THEN ((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) OR ((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND ((created_by_staff = ( SELECT app.current_actor_id() AS current_actor_id)) OR (id = ANY (( SELECT app.own_internal_reminder_ids() AS own_internal_reminder_ids)::uuid[])))))
    ELSE
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id IN ( SELECT app.own_client_id_set() AS own_client_id_set))
        ELSE false
    END
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE
    WHEN (client_id IS NULL) THEN ((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) OR ((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND ((created_by_staff = ( SELECT app.current_actor_id() AS current_actor_id)) OR (id = ANY (( SELECT app.own_internal_reminder_ids() AS own_internal_reminder_ids)::uuid[])))))
    ELSE (
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        ELSE false
    END AND (EXISTS ( SELECT 1
       FROM public.client existing
      WHERE (existing.id = client_reminder.client_id))))
END));
