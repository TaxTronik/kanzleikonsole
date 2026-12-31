CREATE POLICY staff_user_update ON public.staff_user
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING ((((( SELECT app.client_scope() AS client_scope) IS NOT NULL) OR ((( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (id = ( SELECT app.current_actor_id() AS current_actor_id)) AND active)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND ((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) OR ((id = ( SELECT app.current_actor_id() AS current_actor_id)) AND active) OR ((account_kind = 'FIBU_AUDITOR'::public.staff_account_kind) AND ( SELECT app.staff_has_permission('FIBU_AUDITOR_MANAGE'::text) AS staff_has_permission))) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
