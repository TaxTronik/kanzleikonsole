CREATE POLICY client_staff_system ON public.client
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.client_scope() AS client_scope)
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN ((NOT vertraulich) OR (id = ANY (( SELECT app.own_client_ids() AS own_client_ids)::uuid[])))
    WHEN 'ONLY'::text THEN (id IN ( SELECT app.own_client_id_set() AS own_client_id_set))
    ELSE false
END))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.client_scope() AS client_scope)
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN ((NOT vertraulich) OR (id = ANY (( SELECT app.own_client_ids() AS own_client_ids)::uuid[])))
    WHEN 'ONLY'::text THEN (id = ANY (( SELECT app.own_client_ids() AS own_client_ids)::uuid[]))
    ELSE false
END));
