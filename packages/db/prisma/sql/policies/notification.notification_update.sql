CREATE POLICY notification_update ON public.notification
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    WHEN 'STAFF'::text THEN (( SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id()) AS notification_staff_actor_is_active) AND ((staff_id IS NULL) OR (staff_id = ( SELECT app.current_actor_id() AS current_actor_id))) AND
    CASE
        WHEN (client_id IS NULL) THEN app.notification_neutral_scope_is_valid(tenant_id, resource_type, resource_id)
        ELSE (
        CASE ( SELECT app.client_scope() AS client_scope)
            WHEN 'ALL'::text THEN true
            WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
            WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
            ELSE false
        END AND app.notification_resource_matches_client(tenant_id, resource_type, resource_id, client_id))
    END)
    ELSE false
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    WHEN 'STAFF'::text THEN (( SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id()) AS notification_staff_actor_is_active) AND ((staff_id IS NULL) OR (staff_id = ( SELECT app.current_actor_id() AS current_actor_id))) AND
    CASE
        WHEN (client_id IS NULL) THEN app.notification_neutral_scope_is_valid(tenant_id, resource_type, resource_id)
        ELSE (
        CASE ( SELECT app.client_scope() AS client_scope)
            WHEN 'ALL'::text THEN true
            WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
            WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
            ELSE false
        END AND (EXISTS ( SELECT 1
           FROM public.client existing
          WHERE (existing.id = notification.client_id))) AND app.notification_resource_matches_client(tenant_id, resource_type, resource_id, client_id))
    END)
    ELSE false
END));
