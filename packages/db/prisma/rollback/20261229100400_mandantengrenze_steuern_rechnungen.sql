-- Rücknahme von Migration 20261229100400_mandantengrenze_steuern_rechnungen: stellt die Policies
-- auf den Stand davor. Daten, Funktionen und Trigger bleiben unberührt.
-- Anwendung: docs/operations/disaster-recovery.md, Abschnitt 9.3.
BEGIN;

-- tax_deadline
DROP POLICY tax_deadline_staff_system ON public.tax_deadline;
CREATE POLICY tax_deadline_isolation ON public.tax_deadline
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- tax_schedule_config
DROP POLICY tax_schedule_config_staff_system ON public.tax_schedule_config;
CREATE POLICY tax_schedule_config_isolation ON public.tax_schedule_config
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- tax_filing
DROP POLICY tax_filing_staff_system ON public.tax_filing;
DROP POLICY tax_filing_contact_select ON public.tax_filing;
CREATE POLICY tax_filing_isolation ON public.tax_filing
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- tax_notice
DROP POLICY tax_notice_staff_system ON public.tax_notice;
DROP POLICY tax_notice_contact_select ON public.tax_notice;
CREATE POLICY tax_notice_isolation ON public.tax_notice
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- elster_kontoabfrage
DROP POLICY elster_kontoabfrage_staff_system ON public.elster_kontoabfrage;
CREATE POLICY elster_kontoabfrage_isolation ON public.elster_kontoabfrage
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- invoice
DROP POLICY invoice_staff_system ON public.invoice;
DROP POLICY invoice_contact_select ON public.invoice;
CREATE POLICY invoice_isolation ON public.invoice
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- invoice_position
DROP POLICY invoice_position_staff_system ON public.invoice_position;
CREATE POLICY invoice_position_isolation ON public.invoice_position
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM invoice i
  WHERE ((i.id = invoice_position.invoice_id) AND (i.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM invoice i
  WHERE ((i.id = invoice_position.invoice_id) AND (i.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- bwa_period
DROP POLICY bwa_period_staff_system ON public.bwa_period;
DROP POLICY bwa_period_contact_select ON public.bwa_period;
CREATE POLICY bwa_period_isolation ON public.bwa_period
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- bwa_position
DROP POLICY bwa_position_staff_system ON public.bwa_position;
DROP POLICY bwa_position_contact_select ON public.bwa_position;
CREATE POLICY bwa_position_isolation ON public.bwa_position
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM bwa_period p
  WHERE ((p.id = bwa_position.period_id) AND (p.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM bwa_period p
  WHERE ((p.id = bwa_position.period_id) AND (p.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- bwa_plan
DROP POLICY bwa_plan_staff_system ON public.bwa_plan;
DROP POLICY bwa_plan_contact_select ON public.bwa_plan;
DROP POLICY bwa_plan_contact_insert ON public.bwa_plan;
DROP POLICY bwa_plan_contact_update ON public.bwa_plan;
CREATE POLICY bwa_plan_isolation ON public.bwa_plan
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

-- bwa_plan_line
DROP POLICY bwa_plan_line_staff_system ON public.bwa_plan_line;
DROP POLICY bwa_plan_line_contact_select ON public.bwa_plan_line;
DROP POLICY bwa_plan_line_contact_insert ON public.bwa_plan_line;
CREATE POLICY bwa_plan_line_isolation ON public.bwa_plan_line
  AS PERMISSIVE
  FOR ALL
  USING ((EXISTS ( SELECT 1
   FROM bwa_plan p
  WHERE ((p.id = bwa_plan_line.plan_id) AND (p.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM bwa_plan p
  WHERE ((p.id = bwa_plan_line.plan_id) AND (p.tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))))));

-- payroll_intake
DROP POLICY payroll_intake_employer_update ON public.payroll_intake;
CREATE POLICY payroll_intake_employer_update ON public.payroll_intake
  AS PERMISSIVE
  FOR UPDATE
  USING ((id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[])))
  WITH CHECK ((id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[])));

-- payroll_employee_invite
DROP POLICY payroll_employee_invite_employer_select ON public.payroll_employee_invite;
DROP POLICY payroll_employee_invite_employer_insert ON public.payroll_employee_invite;
DROP POLICY payroll_employee_invite_employer_update ON public.payroll_employee_invite;
CREATE POLICY payroll_invite_employer ON public.payroll_employee_invite
  AS PERMISSIVE
  FOR ALL
  USING ((intake_id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[])))
  WITH CHECK (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (intake_id = ANY (( SELECT app.contact_payroll_intake_ids() AS contact_payroll_intake_ids)::uuid[]))));

COMMIT;
