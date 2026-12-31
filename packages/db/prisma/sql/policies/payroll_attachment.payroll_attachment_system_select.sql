CREATE POLICY payroll_attachment_system_select ON public.payroll_attachment
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (audience <> 'STAFF'::text)));
