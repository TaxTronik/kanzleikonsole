CREATE POLICY elster_uebermittlung_ereignis_access ON public.elster_uebermittlung_ereignis
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.client_scope() AS client_scope)
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
    ELSE false
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    WHEN 'STAFF'::text THEN (
    CASE ( SELECT app.client_scope() AS client_scope)
        WHEN 'ALL'::text THEN true
        WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
        ELSE false
    END AND (EXISTS ( SELECT 1
       FROM public.client existing
      WHERE (existing.id = elster_uebermittlung_ereignis.client_id))))
    ELSE false
END));
