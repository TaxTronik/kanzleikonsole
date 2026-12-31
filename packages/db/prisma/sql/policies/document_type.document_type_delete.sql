CREATE POLICY document_type_delete ON public.document_type
  AS PERMISSIVE
  FOR DELETE
  TO PUBLIC
  USING (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))));
