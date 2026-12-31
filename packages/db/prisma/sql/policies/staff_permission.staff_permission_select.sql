CREATE POLICY staff_permission_select ON public.staff_permission
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = staff_permission.staff_user_id) AND (su.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))));
