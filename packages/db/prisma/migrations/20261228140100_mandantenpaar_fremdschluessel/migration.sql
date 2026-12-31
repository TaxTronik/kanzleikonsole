-- ACCESS-TENANT-RLS-001.
--
-- Dass tenant_id und client_id einer Zeile zusammengehören, prüfte bisher der Trigger
-- "00_tenant_client_pair_integrity" auf 55 Tabellen. Er las und sperrte den Mandanten
-- mit den Rechten des Aufrufers und sah ihn unter einer engeren Policy nicht mehr. An
-- seine Stelle tritt der Fremdschlüssel (tenant_id, client_id) → client (tenant_id, id).
-- PostgreSQL prüft ihn unabhängig von RLS, auch für den Eigentümer und auch dann, wenn
-- sich der Mandant ändert.
--
--   - 42 Tabellen: Der einfache Fremdschlüssel wird ersetzt. Name und Löschregel bleiben.
--   - appointment, document, phone_note, risk_analysis: ON DELETE SET NULL leert nur
--     client_id. Ohne Spaltenliste scheiterte das Löschen an tenant_id NOT NULL.
--   - 10 Tabellen haben den zusammengesetzten Fremdschlüssel schon.
--   - elster_uebermittlung und elster_uebermittlung_ereignis sind über die
--     Steuerverbindung gebunden, die ihn hat.
--   - time_entry hatte weder für den Mandanten noch für die Kanzlei einen. Der Mandant
--     bekommt NO ACTION: Ohne Mandant gälte der Eintrag als interne Zeit, und Zeiten
--     sollen nicht mit dem Mandanten verschwinden.
--
-- ON UPDATE ist überall NO ACTION. Kennung und Kanzlei eines Mandanten sind ohnehin
-- unveränderlich (Trigger auf client); 14 Tabellen trugen noch ein wirkungsloses CASCADE.
--
-- Sperren: Die Zählung vorab hält niemanden auf. Danach sind client und die Tabellen bis
-- zum COMMIT gesperrt: gemessen 1,2 s bei 4,7 Mio. Zeilen (je 1 Mio. in document,
-- notification und time_entry, Rest kleiner); die App wartet bis zu 5 s. NOT VALID mit
-- anschließendem VALIDATE verkürzte das nur über mehrere Transaktionen und ließe bei
-- einem Abbruch einen halben Stand zurück. LOCK TABLE nimmt alle Sperren vor der Prüfung,
-- damit das Zeitfenster für eine Verklemmung mit einer laufenden Transaktion kurz bleibt.
--
-- Kanonische Quellen (docs/development/kanonische-sql-quellen.md):
--   entfällt: functions/app.enforce_tenant_client_pair_integrity().sql
--   entfällt: triggers/<55 Tabellen>.00_tenant_client_pair_integrity.sql

-- Die Prüfung steht vor BEGIN: Scheitert sie in einer offenen Transaktion, zeigt `prisma
-- migrate deploy` nur „current transaction is aborted“ statt dieser Meldung.
--
-- Abweichungen nie selbst umhängen oder löschen: Eine Zeile mit fremdem oder fehlendem
-- Mandanten ist eine Störung der Mandantentrennung und wird von Hand geklärt.
DO $$
DECLARE
  tabelle text;
  anzahl bigint;
  abweichungen text[] := ARRAY[]::text[];
BEGIN
  FOR tabelle IN
    SELECT c.relname
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace
       AND c.relkind IN ('r', 'p')
       AND (SELECT count(*) FROM pg_attribute a
             WHERE a.attrelid = c.oid AND NOT a.attisdropped
               AND a.attname IN ('tenant_id', 'client_id')) = 2
     ORDER BY c.relname
  LOOP
    EXECUTE format(
      'SELECT count(*) FROM public.%I kind
        WHERE kind.client_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.client mandant
                           WHERE mandant.tenant_id = kind.tenant_id
                             AND mandant.id = kind.client_id)',
      tabelle
    ) INTO anzahl;
    IF anzahl > 0 THEN
      abweichungen := abweichungen || format('%s.client_id=%s', tabelle, anzahl);
    END IF;
  END LOOP;

  SELECT count(*) INTO anzahl
    FROM public.time_entry zeit
   WHERE NOT EXISTS (SELECT 1 FROM public.tenant kanzlei WHERE kanzlei.id = zeit.tenant_id);
  IF anzahl > 0 THEN
    abweichungen := abweichungen || format('time_entry.tenant_id=%s', anzahl);
  END IF;

  IF cardinality(abweichungen) > 0 THEN
    RAISE EXCEPTION 'Zeilen ohne passenden Mandanten derselben Kanzlei: %.',
      array_to_string(abweichungen, ', ')
      USING ERRCODE = 'foreign_key_violation',
            HINT = 'Jede Zeile fachlich klären und den richtigen Mandanten eintragen. Schutztrigger halten ihn an Hinweisen und verknüpften Dokumenten fest; Suche und Änderung nennt docs/operations/day-2-operations.md, Abschnitt „Abgebrochene Migration“.';
  END IF;
END
$$;

BEGIN;

LOCK TABLE public.client, public.tenant,
  public.appointment, public.appointment_request, public.bwa_period, public.bwa_plan,
  public.client_assistance_case, public.client_consent, public.client_contact,
  public.client_custom_field_value, public.client_handover, public.client_interaction,
  public.client_master_change_request, public.client_reminder,
  public.client_responsibility, public.client_tax_registration, public.document,
  public.document_folder, public.elster_kontoabfrage, public.elster_uebermittlung,
  public.elster_uebermittlung_ereignis, public.fibu_document_reference,
  public.form_submission, public.gwg_check, public.gwg_onboarding_invite,
  public.gwg_person_anchor, public.gwg_structure_binding, public.invoice,
  public.mail_outbox, public.mandate_artifact, public.mandate_offboarding,
  public.mandate_structure_version, public.notification, public.payroll_intake,
  public.pending_binder, public.phone_note, public.portal_inbox_attachment,
  public.portal_inbox_message, public.portal_inbox_read, public.portal_inbox_thread,
  public.portal_inbox_upload_batch, public.power_of_attorney, public.request,
  public.risk_analysis, public.screening_review, public.screening_run, public.stbvv_quote,
  public.tax_deadline, public.tax_filing, public.tax_notice, public.tax_schedule_config,
  public.tcms_document_reference, public.tcms_portal_report, public.time_entry,
  public.vdb_record, public.workflow_instance, public.year_end_campaign_entry
  IN ACCESS EXCLUSIVE MODE;

-- Reihenfolge der Gruppen: Beim Löschen eines Mandanten laufen Kaskaden und SET NULL
-- vor den Prüfungen, weil PostgreSQL in der Reihenfolge der Anlage vorgeht.
ALTER TABLE public.appointment_request
  DROP CONSTRAINT appointment_request_client_id_fkey,
  ADD CONSTRAINT appointment_request_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.bwa_period
  DROP CONSTRAINT bwa_period_client_id_fkey,
  ADD CONSTRAINT bwa_period_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.bwa_plan
  DROP CONSTRAINT bwa_plan_client_fk,
  ADD CONSTRAINT bwa_plan_client_fk FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.client_consent
  DROP CONSTRAINT client_consent_client_fkey,
  ADD CONSTRAINT client_consent_client_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.client_contact
  DROP CONSTRAINT client_contact_client_id_fkey,
  ADD CONSTRAINT client_contact_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.client_custom_field_value
  DROP CONSTRAINT client_custom_field_value_client_fk,
  ADD CONSTRAINT client_custom_field_value_client_fk FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.client_handover
  DROP CONSTRAINT client_handover_client_id_fkey,
  ADD CONSTRAINT client_handover_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.client_master_change_request
  DROP CONSTRAINT client_master_change_request_client_fk,
  ADD CONSTRAINT client_master_change_request_client_fk FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.client_reminder
  DROP CONSTRAINT client_reminder_client_fk,
  ADD CONSTRAINT client_reminder_client_fk FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.client_responsibility
  DROP CONSTRAINT client_responsibility_client_fkey,
  ADD CONSTRAINT client_responsibility_client_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.document_folder
  DROP CONSTRAINT document_folder_client_id_fkey,
  ADD CONSTRAINT document_folder_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.elster_kontoabfrage
  DROP CONSTRAINT elster_kontoabfrage_client_fkey,
  ADD CONSTRAINT elster_kontoabfrage_client_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.form_submission
  DROP CONSTRAINT form_submission_client_fkey,
  ADD CONSTRAINT form_submission_client_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.gwg_onboarding_invite
  DROP CONSTRAINT gwg_invite_client_fkey,
  ADD CONSTRAINT gwg_invite_client_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.gwg_person_anchor
  DROP CONSTRAINT gwg_person_anchor_client_id_fkey,
  ADD CONSTRAINT gwg_person_anchor_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.notification
  DROP CONSTRAINT notification_client_id_fkey,
  ADD CONSTRAINT notification_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.pending_binder
  DROP CONSTRAINT pending_binder_client_fk,
  ADD CONSTRAINT pending_binder_client_fk FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.request
  DROP CONSTRAINT request_client_id_fkey,
  ADD CONSTRAINT request_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.tax_deadline
  DROP CONSTRAINT tax_deadline_client_fkey,
  ADD CONSTRAINT tax_deadline_client_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.tax_filing
  DROP CONSTRAINT tax_filing_client_fk,
  ADD CONSTRAINT tax_filing_client_fk FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.tax_notice
  DROP CONSTRAINT tax_notice_client_fkey,
  ADD CONSTRAINT tax_notice_client_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.tax_schedule_config
  DROP CONSTRAINT tax_schedule_config_client_fkey,
  ADD CONSTRAINT tax_schedule_config_client_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.tcms_portal_report
  DROP CONSTRAINT tcms_portal_report_client_id_fkey,
  ADD CONSTRAINT tcms_portal_report_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public.workflow_instance
  DROP CONSTRAINT workflow_instance_client_fkey,
  ADD CONSTRAINT workflow_instance_client_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE public.appointment
  DROP CONSTRAINT appointment_client_id_fkey,
  ADD CONSTRAINT appointment_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE SET NULL (client_id) ON UPDATE NO ACTION;
ALTER TABLE public.document
  DROP CONSTRAINT document_client_id_fkey,
  ADD CONSTRAINT document_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE SET NULL (client_id) ON UPDATE NO ACTION;
ALTER TABLE public.phone_note
  DROP CONSTRAINT phone_note_client_id_fkey,
  ADD CONSTRAINT phone_note_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE SET NULL (client_id) ON UPDATE NO ACTION;
ALTER TABLE public.risk_analysis
  DROP CONSTRAINT risk_analysis_client_fk,
  ADD CONSTRAINT risk_analysis_client_fk FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE SET NULL (client_id) ON UPDATE NO ACTION;

ALTER TABLE public.client_assistance_case
  DROP CONSTRAINT client_assistance_case_client_id_fkey,
  ADD CONSTRAINT client_assistance_case_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.client_interaction
  DROP CONSTRAINT client_interaction_client_id_fkey,
  ADD CONSTRAINT client_interaction_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.fibu_document_reference
  DROP CONSTRAINT fibu_document_reference_client_id_fkey,
  ADD CONSTRAINT fibu_document_reference_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.gwg_check
  DROP CONSTRAINT gwg_check_client_id_fkey,
  ADD CONSTRAINT gwg_check_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.gwg_structure_binding
  DROP CONSTRAINT gwg_structure_binding_client_id_fkey,
  ADD CONSTRAINT gwg_structure_binding_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.mandate_artifact
  DROP CONSTRAINT mandate_artifact_client_id_fkey,
  ADD CONSTRAINT mandate_artifact_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.mandate_offboarding
  DROP CONSTRAINT mandate_offboarding_client_id_fkey,
  ADD CONSTRAINT mandate_offboarding_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.mandate_structure_version
  DROP CONSTRAINT mandate_structure_version_client_id_fkey,
  ADD CONSTRAINT mandate_structure_version_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.payroll_intake
  DROP CONSTRAINT payroll_intake_client_id_fkey,
  ADD CONSTRAINT payroll_intake_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.power_of_attorney
  DROP CONSTRAINT power_of_attorney_client_id_fkey,
  ADD CONSTRAINT power_of_attorney_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.tcms_document_reference
  DROP CONSTRAINT tcms_document_reference_client_id_fkey,
  ADD CONSTRAINT tcms_document_reference_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.vdb_record
  DROP CONSTRAINT vdb_record_client_id_fkey,
  ADD CONSTRAINT vdb_record_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public.year_end_campaign_entry
  DROP CONSTRAINT year_end_campaign_entry_client_id_fkey,
  ADD CONSTRAINT year_end_campaign_entry_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE public.invoice
  DROP CONSTRAINT invoice_client_id_fkey,
  ADD CONSTRAINT invoice_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE public.time_entry
  ADD CONSTRAINT time_entry_tenant_id_fkey FOREIGN KEY (tenant_id)
    REFERENCES public.tenant (id) ON DELETE CASCADE ON UPDATE NO ACTION,
  ADD CONSTRAINT time_entry_tenant_id_client_id_fkey FOREIGN KEY (tenant_id, client_id)
    REFERENCES public.client (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;

DROP TRIGGER "00_tenant_client_pair_integrity" ON public.appointment;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.appointment_request;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.bwa_period;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.bwa_plan;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_assistance_case;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_consent;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_contact;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_custom_field_value;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_handover;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_interaction;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_master_change_request;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_reminder;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_responsibility;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.client_tax_registration;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.document;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.document_folder;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.elster_kontoabfrage;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.elster_uebermittlung;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.elster_uebermittlung_ereignis;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.fibu_document_reference;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.form_submission;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.gwg_check;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.gwg_onboarding_invite;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.gwg_person_anchor;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.gwg_structure_binding;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.invoice;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.mail_outbox;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.mandate_artifact;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.mandate_offboarding;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.mandate_structure_version;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.notification;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.payroll_intake;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.pending_binder;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.phone_note;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.portal_inbox_attachment;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.portal_inbox_message;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.portal_inbox_read;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.portal_inbox_thread;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.portal_inbox_upload_batch;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.power_of_attorney;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.request;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.risk_analysis;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.screening_review;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.screening_run;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.stbvv_quote;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.tax_deadline;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.tax_filing;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.tax_notice;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.tax_schedule_config;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.tcms_document_reference;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.tcms_portal_report;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.time_entry;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.vdb_record;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.workflow_instance;
DROP TRIGGER "00_tenant_client_pair_integrity" ON public.year_end_campaign_entry;
DROP FUNCTION app.enforce_tenant_client_pair_integrity();

COMMIT;
