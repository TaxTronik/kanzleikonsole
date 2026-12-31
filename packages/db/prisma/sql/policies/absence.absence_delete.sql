CREATE POLICY absence_delete ON public.absence
  AS PERMISSIVE
  FOR DELETE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) IS NOT NULL) AND (staff_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
