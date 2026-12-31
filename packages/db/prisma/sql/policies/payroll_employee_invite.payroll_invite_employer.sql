CREATE POLICY payroll_invite_employer ON public.payroll_employee_invite
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((intake_id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[])))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (intake_id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[]))));
