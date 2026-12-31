CREATE POLICY form_field_insert ON public.form_field
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.client_scope() AS client_scope) = 'ALL'::text) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM public.form_template eltern
  WHERE ((eltern.id = form_field.template_id) AND (eltern.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))))));
