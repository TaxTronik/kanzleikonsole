-- ACCESS-TENANT-RLS-001 / ACCESS-CLIENT-MODE-001.
--
-- Steuertermine, Erklärungen, Bescheide, ELSTER-Kontoabfrage, BWA, Rechnungen und Lohn-Einladungen.
-- Jede Tabelle bekommt statt der Prüfung auf die Kanzlei getrennte Regeln für Personal und
-- Systemprozesse und für Kontakte. Permissive Policies gelten nebeneinander; deshalb entfällt
-- die breite Policy in derselben Migration.
--
-- Rücknahme: packages/db/prisma/rollback/20261229100400_mandantengrenze_steuern_rechnungen.sql.
BEGIN;

-- tax_deadline
DROP POLICY tax_deadline_isolation ON public.tax_deadline;
CREATE POLICY tax_deadline_staff_system ON public.tax_deadline
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = tax_deadline.client_id)
  );

-- tax_schedule_config
DROP POLICY tax_schedule_config_isolation ON public.tax_schedule_config;
CREATE POLICY tax_schedule_config_staff_system ON public.tax_schedule_config
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = tax_schedule_config.client_id)
  );

-- tax_filing
DROP POLICY tax_filing_isolation ON public.tax_filing;
CREATE POLICY tax_filing_staff_system ON public.tax_filing
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = tax_filing.client_id)
  );
CREATE POLICY tax_filing_contact_select ON public.tax_filing
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND shared_with_client
  );

-- tax_notice
DROP POLICY tax_notice_isolation ON public.tax_notice;
CREATE POLICY tax_notice_staff_system ON public.tax_notice
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = tax_notice.client_id)
  );
CREATE POLICY tax_notice_contact_select ON public.tax_notice
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

-- elster_kontoabfrage
DROP POLICY elster_kontoabfrage_isolation ON public.elster_kontoabfrage;
CREATE POLICY elster_kontoabfrage_staff_system ON public.elster_kontoabfrage
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = elster_kontoabfrage.client_id)
  );

-- invoice
-- Entwürfe bleiben bei der Kanzlei.
DROP POLICY invoice_isolation ON public.invoice;
CREATE POLICY invoice_staff_system ON public.invoice
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = invoice.client_id)
  );
CREATE POLICY invoice_contact_select ON public.invoice
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND status <> 'DRAFT'
  );

-- invoice_position
DROP POLICY invoice_position_isolation ON public.invoice_position;
CREATE POLICY invoice_position_staff_system ON public.invoice_position
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.invoice parent WHERE parent.id = invoice_position.invoice_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.invoice parent WHERE parent.id = invoice_position.invoice_id)
  );

-- bwa_period
DROP POLICY bwa_period_isolation ON public.bwa_period;
CREATE POLICY bwa_period_staff_system ON public.bwa_period
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = bwa_period.client_id)
  );
CREATE POLICY bwa_period_contact_select ON public.bwa_period
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );

-- bwa_position
DROP POLICY bwa_position_isolation ON public.bwa_position;
CREATE POLICY bwa_position_staff_system ON public.bwa_position
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.bwa_period parent WHERE parent.id = bwa_position.period_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.bwa_period parent WHERE parent.id = bwa_position.period_id)
  );
CREATE POLICY bwa_position_contact_select ON public.bwa_position
  FOR SELECT
  USING (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.bwa_period parent WHERE parent.id = bwa_position.period_id)
  );

-- bwa_plan
-- Kontakte führen eigene Planungen und lesen die der Kanzlei.
DROP POLICY bwa_plan_isolation ON public.bwa_plan;
CREATE POLICY bwa_plan_staff_system ON public.bwa_plan
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = bwa_plan.client_id)
  );
CREATE POLICY bwa_plan_contact_select ON public.bwa_plan
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
  );
CREATE POLICY bwa_plan_contact_insert ON public.bwa_plan
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by_type = 'CLIENT_CONTACT'
    AND created_by = (SELECT app.current_actor_id())
    AND updated_by_type = 'CLIENT_CONTACT'
    AND updated_by = (SELECT app.current_actor_id())
  );
CREATE POLICY bwa_plan_contact_update ON public.bwa_plan
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by_type = 'CLIENT_CONTACT'
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by_type = 'CLIENT_CONTACT'
    AND updated_by_type = 'CLIENT_CONTACT'
    AND updated_by = (SELECT app.current_actor_id())
  );

-- bwa_plan_line
DROP POLICY bwa_plan_line_isolation ON public.bwa_plan_line;
CREATE POLICY bwa_plan_line_staff_system ON public.bwa_plan_line
  FOR ALL
  USING (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.bwa_plan parent WHERE parent.id = bwa_plan_line.plan_id)
  )
  WITH CHECK (
    (SELECT app.current_actor_type()) = ANY (ARRAY['STAFF', 'SYSTEM'])
    AND EXISTS (SELECT 1 FROM public.bwa_plan parent WHERE parent.id = bwa_plan_line.plan_id)
  );
CREATE POLICY bwa_plan_line_contact_select ON public.bwa_plan_line
  FOR SELECT
  USING (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.bwa_plan parent WHERE parent.id = bwa_plan_line.plan_id)
  );
CREATE POLICY bwa_plan_line_contact_insert ON public.bwa_plan_line
  FOR INSERT
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND EXISTS (SELECT 1 FROM public.bwa_plan parent WHERE parent.id = bwa_plan_line.plan_id AND parent.created_by_type = 'CLIENT_CONTACT')
  );

-- payroll_intake
-- Die Freigabe des Arbeitgebers gilt dem Fall; der Mandant muss trotzdem der eigene bleiben.
DROP POLICY payroll_intake_employer_update ON public.payroll_intake;
CREATE POLICY payroll_intake_employer_update ON public.payroll_intake
  FOR UPDATE
  USING (
    id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[])
  )
  WITH CHECK (
    id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[])
    AND client_id = (SELECT app.contact_open_client_id())
  );

-- payroll_employee_invite
-- Der Arbeitgeber lädt ein und widerruft, löscht aber nichts.
DROP POLICY payroll_invite_employer ON public.payroll_employee_invite;
CREATE POLICY payroll_employee_invite_employer_select ON public.payroll_employee_invite
  FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[])
  );
CREATE POLICY payroll_employee_invite_employer_insert ON public.payroll_employee_invite
  FOR INSERT
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[])
  );
CREATE POLICY payroll_employee_invite_employer_update ON public.payroll_employee_invite
  FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[])
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[])
  );

COMMIT;
