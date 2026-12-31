CREATE POLICY document_payroll_restriction ON public.document
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (((NOT requires_payroll_access) OR
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE ( SELECT app.staff_has_permission('PAYROLL_MANAGE'::text) AS staff_has_permission)
END))
  WITH CHECK (((NOT requires_payroll_access) OR
CASE ( SELECT app.current_actor_type() AS current_actor_type)
    WHEN 'SYSTEM'::text THEN true
    ELSE ( SELECT app.staff_has_permission('PAYROLL_MANAGE'::text) AS staff_has_permission)
END));
