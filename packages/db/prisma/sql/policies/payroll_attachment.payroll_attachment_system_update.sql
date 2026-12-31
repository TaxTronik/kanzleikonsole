CREATE POLICY payroll_attachment_system_update ON public.payroll_attachment
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (audience <> 'STAFF'::text) AND (status = 'PENDING'::text)))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (( SELECT app.current_actor_type() AS current_actor_type) = 'SYSTEM'::text) AND (status = ANY (ARRAY['COMPLETE'::text, 'BLOCKED'::text]))));
