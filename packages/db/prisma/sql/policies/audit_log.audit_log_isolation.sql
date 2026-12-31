CREATE POLICY audit_log_isolation ON public.audit_log
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE
    WHEN (( SELECT app.client_scope() AS client_scope) IS NOT NULL) THEN true
    ELSE ((actor_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND ((actor_type)::text = ( SELECT app.current_actor_type() AS current_actor_type)))
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ((( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) OR ((actor_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND ((actor_type)::text = ( SELECT app.current_actor_type() AS current_actor_type))))));
