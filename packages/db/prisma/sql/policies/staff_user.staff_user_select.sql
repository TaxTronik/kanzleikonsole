CREATE POLICY staff_user_select ON public.staff_user
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING ((((( SELECT app.client_scope() AS client_scope) IS NOT NULL) OR ((( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (id = ( SELECT app.current_actor_id() AS current_actor_id)) AND active)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
