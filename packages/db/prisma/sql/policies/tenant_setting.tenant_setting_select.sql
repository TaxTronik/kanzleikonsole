CREATE POLICY tenant_setting_select ON public.tenant_setting
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING ((((( SELECT app.client_scope() AS client_scope) IS NOT NULL) OR ((key = 'modules'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = ( SELECT app.current_actor_id() AS current_actor_id)) AND su.active))))) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
