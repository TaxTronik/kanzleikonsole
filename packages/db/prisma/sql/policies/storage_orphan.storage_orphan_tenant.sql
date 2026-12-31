CREATE POLICY storage_orphan_tenant ON public.storage_orphan
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
