CREATE POLICY screening_run_insert ON public.screening_run
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN (created_by IS NULL)
    WHEN 'STAFF'::text THEN ((created_by = ( SELECT app.current_actor_id() AS current_actor_id)) AND
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        ELSE false
    END AND (EXISTS ( SELECT 1
       FROM public.client existing
      WHERE (existing.id = screening_run.client_id))))
    ELSE false
END));
