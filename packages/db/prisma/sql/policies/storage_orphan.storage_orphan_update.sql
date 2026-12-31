CREATE POLICY storage_orphan_update ON public.storage_orphan
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
