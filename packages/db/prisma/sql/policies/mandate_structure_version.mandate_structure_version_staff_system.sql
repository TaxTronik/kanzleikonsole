CREATE POLICY mandate_structure_version_staff_system ON public.mandate_structure_version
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
CASE ( SELECT app.client_scope() AS client_scope)
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
    ELSE false
END AND (EXISTS ( SELECT 1
   FROM public.client existing
  WHERE (existing.id = mandate_structure_version.client_id)))));
