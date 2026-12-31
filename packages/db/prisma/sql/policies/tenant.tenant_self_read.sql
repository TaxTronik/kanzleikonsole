CREATE POLICY tenant_self_read ON public.tenant
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) IS DISTINCT FROM 'PORTAL_GAST'::text)));
