CREATE POLICY payroll_external_task_staff ON public.payroll_external_task
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ( SELECT app.staff_has_permission('PAYROLL_MANAGE'::text) AS staff_has_permission) AND (EXISTS ( SELECT 1
   FROM public.payroll_intake i
  WHERE (i.id = payroll_external_task.intake_id)))))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND ( SELECT app.staff_has_permission('PAYROLL_MANAGE'::text) AS staff_has_permission) AND (EXISTS ( SELECT 1
   FROM public.payroll_intake i
  WHERE (i.id = payroll_external_task.intake_id)))));
