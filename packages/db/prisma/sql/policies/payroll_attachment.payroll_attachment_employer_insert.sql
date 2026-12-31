CREATE POLICY payroll_attachment_employer_insert ON public.payroll_attachment
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (intake_id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[])) AND (audience = 'EMPLOYER'::text) AND (uploaded_by = ( SELECT app.current_actor_id() AS current_actor_id)) AND (status = 'PENDING'::text) AND (storage_version_id IS NULL) AND app.kontakt_speicherort_frei('general'::text, storage_key) AND (storage_bucket = 'general'::text)));
