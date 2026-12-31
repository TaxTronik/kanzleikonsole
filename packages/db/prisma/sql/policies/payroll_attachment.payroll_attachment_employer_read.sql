CREATE POLICY payroll_attachment_employer_read ON public.payroll_attachment
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((intake_id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[])) AND (audience = 'EMPLOYER'::text) AND (uploaded_by = ( SELECT app.current_actor_id() AS current_actor_id))));
