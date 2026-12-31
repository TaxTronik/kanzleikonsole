CREATE POLICY client_responsibility_staff_system_select ON public.client_responsibility
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.client_scope() AS client_scope)
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN ( SELECT app.own_client_id_set() AS own_client_id_set))
    ELSE false
END));
