CREATE POLICY payroll_session_staff ON public.payroll_guest_session
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ( SELECT app.staff_has_permission('PAYROLL_MANAGE'::text) AS staff_has_permission) AND (EXISTS ( SELECT 1
   FROM public.payroll_employee_invite v
  WHERE (v.id = payroll_guest_session.invite_id)))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ( SELECT app.staff_has_permission('PAYROLL_MANAGE'::text) AS staff_has_permission) AND (EXISTS ( SELECT 1
   FROM public.payroll_employee_invite v
  WHERE (v.id = payroll_guest_session.invite_id)))));
