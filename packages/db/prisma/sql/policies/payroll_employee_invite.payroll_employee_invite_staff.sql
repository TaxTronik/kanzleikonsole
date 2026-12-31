CREATE POLICY payroll_employee_invite_staff ON public.payroll_employee_invite
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ( SELECT app.staff_has_permission('PAYROLL_MANAGE'::text) AS staff_has_permission) AND (EXISTS ( SELECT 1
   FROM public.payroll_intake i
  WHERE (i.id = payroll_employee_invite.intake_id)))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ( SELECT app.staff_has_permission('PAYROLL_MANAGE'::text) AS staff_has_permission) AND (EXISTS ( SELECT 1
   FROM public.payroll_intake i
  WHERE (i.id = payroll_employee_invite.intake_id)))));
