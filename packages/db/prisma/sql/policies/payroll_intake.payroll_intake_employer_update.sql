CREATE POLICY payroll_intake_employer_update ON public.payroll_intake
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING ((id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[])))
  WITH CHECK ((id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[])));
