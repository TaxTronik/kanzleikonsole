CREATE POLICY payroll_employee_invite_employer_insert ON public.payroll_employee_invite
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (intake_id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[]))));
