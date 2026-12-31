CREATE POLICY payroll_grant_employer_read ON public.payroll_employer_grant
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (contact_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (intake_id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[]))));
