CREATE POLICY storage_orphan_select ON public.storage_orphan
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
