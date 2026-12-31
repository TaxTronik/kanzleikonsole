CREATE POLICY payroll_intake_employer_read ON public.payroll_intake
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING ((id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[])));
