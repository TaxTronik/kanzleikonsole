CREATE POLICY form_revision_insert ON public.form_submission_revision
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'STAFF'::text THEN (EXISTS ( SELECT 1
       FROM public.form_submission s
      WHERE ((s.id = form_submission_revision.submission_id) AND (s.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
            CASE ( SELECT app.client_scope() AS client_scope)
                WHEN 'ALL'::text THEN true
                WHEN 'EXCEPT'::text THEN (s.client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
                WHEN 'ONLY'::text THEN (s.client_id = ANY (( SELECT app.client_scope_list() AS client_scope_list)::uuid[]))
                ELSE false
            END)))
    ELSE false
END));
