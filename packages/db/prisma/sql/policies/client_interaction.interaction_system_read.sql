CREATE POLICY interaction_system_read ON public.client_interaction
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND (app.current_actor_type() = 'SYSTEM'::text)));
