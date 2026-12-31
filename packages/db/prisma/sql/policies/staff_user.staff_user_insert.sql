CREATE POLICY staff_user_insert ON public.staff_user
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND ((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) OR ((account_kind = 'FIBU_AUDITOR'::public.staff_account_kind) AND ( SELECT app.staff_has_permission('FIBU_AUDITOR_MANAGE'::text) AS staff_has_permission))) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
