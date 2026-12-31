-- ACCESS-CLIENT-MODE-001 / ACCESS-NOTIFICATION-RECIPIENT-001 / ACCESS-TENANT-RLS-001.
--
-- Zugriffsprüfungen in Policies liefen je gelesener Zeile; eine Liste über tausende
-- Zeilen brauchte dafür Sekunden. Jetzt stehen Kanzlei, Akteur, Berechtigung und
-- Umfang der Mandanten als (SELECT app.…()) in der Policy. PostgreSQL bestimmt sie
-- einmal je Anweisung, die Zeile wird nur noch verglichen. Wer was sieht und schreibt,
-- bleibt gleich (policies-je-anweisung.test.ts).
--
-- CASE statt OR, damit der Planer die Zeilenzahl brauchbar schätzt. WITH CHECK fragt
-- wie bisher, ob der Mandant zu Beginn der Anweisung in dieser Kanzlei bestand: Einen in
-- derselben Anweisung angelegten kennt die Liste der ausgenommenen noch nicht.
--
-- Rücknahme: packages/db/prisma/rollback/20261228180200_policies_je_anweisung.sql.
BEGIN;

ALTER POLICY absence_isolation ON public.absence
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY appointment_contact_select ON public.appointment
  USING (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_client_id()) AND kind = 'CLIENT_MEETING'::public.appointment_kind);

ALTER POLICY appointment_isolation ON public.appointment
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) IS DISTINCT FROM 'CLIENT_CONTACT'::text)))
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) IS DISTINCT FROM 'CLIENT_CONTACT'::text)));

ALTER POLICY appointment_request_contact_cancel ON public.appointment_request
  USING (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_client_id()) AND status = 'PENDING'::public.appointment_request_status)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_client_id()) AND status = 'CANCELLED'::public.appointment_request_status AND accepted_slot IS NULL AND accepted_appointment_id IS NULL AND rejection_reason IS NULL AND decided_by_staff IS NULL);

ALTER POLICY appointment_request_contact_insert ON public.appointment_request
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_client_id()) AND created_by_contact = (SELECT app.current_actor_id()) AND status = 'PENDING'::public.appointment_request_status AND accepted_slot IS NULL AND accepted_appointment_id IS NULL AND rejection_reason IS NULL AND decided_by_staff IS NULL);

ALTER POLICY appointment_request_contact_select ON public.appointment_request
  USING (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_client_id()));

ALTER POLICY appointment_request_isolation ON public.appointment_request
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) IS DISTINCT FROM 'CLIENT_CONTACT'::text)))
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) IS DISTINCT FROM 'CLIENT_CONTACT'::text)));

ALTER POLICY audit_anchor_isolation ON public.audit_anchor
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY audit_anchor_lease_isolation ON public.audit_anchor_lease
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY audit_archive_isolation ON public.audit_archive
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY audit_log_isolation ON public.audit_log
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY audit_seal_isolation ON public.audit_seal
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY audit_verify_checkpoint_isolation ON public.audit_verify_checkpoint
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY backup_record_isolation ON public.backup_record
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY bwa_period_isolation ON public.bwa_period
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY bwa_plan_isolation ON public.bwa_plan
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY bwa_plan_line_isolation ON public.bwa_plan_line
  USING ((EXISTS ( SELECT 1
   FROM public.bwa_plan p
  WHERE ((p.id = bwa_plan_line.plan_id) AND (p.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.bwa_plan p
  WHERE ((p.id = bwa_plan_line.plan_id) AND (p.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY bwa_position_isolation ON public.bwa_position
  USING ((EXISTS ( SELECT 1
   FROM public.bwa_period p
  WHERE ((p.id = bwa_position.period_id) AND (p.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.bwa_period p
  WHERE ((p.id = bwa_position.period_id) AND (p.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY client_isolation ON public.client
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY assistance_case_access ON public.client_assistance_case
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END WHEN 'CLIENT_CONTACT' THEN client_id = (SELECT app.contact_open_client_id()) ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_assistance_case.client_id) WHEN 'CLIENT_CONTACT' THEN client_id = (SELECT app.contact_open_client_id()) ELSE false END);

ALTER POLICY assistance_case_system_read ON public.client_assistance_case
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'SYSTEM'::text)));

ALTER POLICY assistance_output_scope ON public.client_assistance_output
  USING ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'CLIENT_CONTACT'::text])) AND (EXISTS ( SELECT 1
   FROM public.client_assistance_revision r
  WHERE (r.id = client_assistance_output.revision_id)))))
  WITH CHECK ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'CLIENT_CONTACT'::text])) AND (EXISTS ( SELECT 1
   FROM public.client_assistance_revision r
  WHERE (r.id = client_assistance_output.revision_id)))));

ALTER POLICY assistance_revision_insert ON public.client_assistance_revision
  WITH CHECK ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'CLIENT_CONTACT'::text])) AND (EXISTS ( SELECT 1
   FROM public.client_assistance_case c
  WHERE (c.id = client_assistance_revision.case_id)))));

ALTER POLICY client_consent_isolation ON public.client_consent
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY client_contact_isolation ON public.client_contact
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY client_custom_field_def_isolation ON public.client_custom_field_def
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY client_custom_field_value_isolation ON public.client_custom_field_value
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY client_handover_isolation ON public.client_handover
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY interaction_contact_read ON public.client_interaction
  USING (tenant_id = (SELECT app.current_tenant_id()) AND contact_id = (SELECT app.current_actor_id()) AND client_id = (SELECT app.contact_client_id()));

ALTER POLICY interaction_contact_reply ON public.client_interaction
  USING (tenant_id = (SELECT app.current_tenant_id()) AND contact_id = (SELECT app.current_actor_id()) AND client_id = (SELECT app.contact_client_id()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND contact_id = (SELECT app.current_actor_id()));

ALTER POLICY interaction_staff ON public.client_interaction
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_interaction.client_id) ELSE false END);

ALTER POLICY interaction_system_read ON public.client_interaction
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'SYSTEM'::text)));

ALTER POLICY client_master_change_request_isolation ON public.client_master_change_request
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY client_reminder_tenant ON public.client_reminder
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY client_reminder_assignee_isolation ON public.client_reminder_assignee
  USING ((EXISTS ( SELECT 1
   FROM public.client_reminder r
  WHERE ((r.id = client_reminder_assignee.reminder_id) AND (r.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.client_reminder r
  WHERE ((r.id = client_reminder_assignee.reminder_id) AND (r.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY client_reminder_counter_tenant_isolation ON public.client_reminder_counter
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY client_reminder_note_tenant ON public.client_reminder_note
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY client_reminder_reference_tenant_isolation ON public.client_reminder_reference
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text]))))
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text]))));

ALTER POLICY client_responsibility_isolation ON public.client_responsibility
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY client_tax_registration_insert ON public.client_tax_registration
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_tax_registration.client_id) ELSE false END);

ALTER POLICY client_tax_registration_select ON public.client_tax_registration
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'CLIENT_CONTACT' THEN client_id = (SELECT app.contact_client_id()) ELSE CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END END);

ALTER POLICY client_tax_registration_update ON public.client_tax_registration
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = client_tax_registration.client_id) ELSE false END);

ALTER POLICY deadline_daily_review_insert ON public.deadline_daily_review
  WITH CHECK ((((SELECT app.current_actor_type()) = 'STAFF'::text) AND (tenant_id = (SELECT app.current_tenant_id())) AND (reviewed_by = (SELECT app.current_actor_id())) AND (EXISTS ( SELECT 1
   FROM (public.staff_user staff
     JOIN public.staff_role sr ON ((sr.staff_user_id = staff.id)))
  WHERE ((staff.id = (SELECT app.current_actor_id())) AND (staff.tenant_id = deadline_daily_review.tenant_id) AND (staff.active = true) AND (sr.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name])))))));

ALTER POLICY deadline_daily_review_select ON public.deadline_daily_review
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (((SELECT app.current_actor_type()) = 'SYSTEM'::text) OR (((SELECT app.current_actor_type()) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM (public.staff_user staff
     JOIN public.staff_role sr ON ((sr.staff_user_id = staff.id)))
  WHERE ((staff.id = (SELECT app.current_actor_id())) AND (staff.tenant_id = deadline_daily_review.tenant_id) AND (staff.active = true) AND (sr.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name])))))))));

ALTER POLICY document_internal_confidential_scope ON public.document
  USING (NOT vertraulich OR (SELECT app.confidential_document_access(app.current_tenant_id())))
  WITH CHECK (NOT vertraulich OR (SELECT app.confidential_document_access(app.current_tenant_id())));

ALTER POLICY document_isolation ON public.document
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY document_mandate_artifact_scope ON public.document
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((NOT has_mandate_artifact) OR app.mandate_artifact_document_allowed(tenant_id, (id)::text))))
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND ((NOT has_mandate_artifact) OR app.mandate_artifact_document_allowed(tenant_id, (id)::text))));

ALTER POLICY document_payroll_restriction ON public.document
  USING (NOT requires_payroll_access OR CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE (SELECT app.staff_has_permission('PAYROLL_MANAGE')) END)
  WITH CHECK (NOT requires_payroll_access OR CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE (SELECT app.staff_has_permission('PAYROLL_MANAGE')) END);

ALTER POLICY document_folder_isolation ON public.document_folder
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY document_type_isolation ON public.document_type
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY document_version_isolation ON public.document_version
  USING ((EXISTS ( SELECT 1
   FROM public.document d
  WHERE ((d.id = document_version.document_id) AND (d.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.document d
  WHERE ((d.id = document_version.document_id) AND (d.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY dsgvo_export_isolation ON public.dsgvo_export
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY dsgvo_request_isolation ON public.dsgvo_request
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY elster_kontoabfrage_isolation ON public.elster_kontoabfrage
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY elster_privacy_acknowledgement_self ON public.elster_privacy_acknowledgement
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'STAFF'::text) AND (staff_user_id = (SELECT app.current_actor_id()))))
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'STAFF'::text) AND (staff_user_id = (SELECT app.current_actor_id()))));

ALTER POLICY elster_uebermittlung_access ON public.elster_uebermittlung
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = elster_uebermittlung.client_id) ELSE false END);

ALTER POLICY elster_uebermittlung_ereignis_access ON public.elster_uebermittlung_ereignis
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = elster_uebermittlung_ereignis.client_id) ELSE false END);

ALTER POLICY email_template_tenant_isolation ON public.email_template
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY fibu_abholung_isolation ON public.fibu_abholung
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY fibu_document_reference_isolation ON public.fibu_document_reference
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY fibu_systemakteur_isolation ON public.fibu_systemakteur
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY form_field_isolation ON public.form_field
  USING ((EXISTS ( SELECT 1
   FROM public.form_template t
  WHERE ((t.id = form_field.template_id) AND (t.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.form_template t
  WHERE ((t.id = form_field.template_id) AND (t.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY form_submission_isolation ON public.form_submission
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY form_revision_insert ON public.form_submission_revision
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN EXISTS (SELECT 1 FROM public.form_submission s WHERE s.id = form_submission_revision.submission_id AND s.tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN s.client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN s.client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END) ELSE false END);

ALTER POLICY form_revision_read ON public.form_submission_revision
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN EXISTS (SELECT 1 FROM public.form_submission s WHERE s.id = form_submission_revision.submission_id AND s.tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN s.client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN s.client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END) WHEN 'CLIENT_CONTACT' THEN EXISTS (SELECT 1 FROM public.form_submission s WHERE s.id = form_submission_revision.submission_id AND s.tenant_id = (SELECT app.current_tenant_id()) AND s.client_id = (SELECT app.contact_client_id())) ELSE false END);

ALTER POLICY form_revision_system_read ON public.form_submission_revision
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'SYSTEM'::text)));

ALTER POLICY form_revision_file_insert ON public.form_submission_revision_file
  WITH CHECK (CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN EXISTS (SELECT 1 FROM public.form_submission_revision r WHERE r.id = form_submission_revision_file.revision_id) ELSE false END);

ALTER POLICY form_revision_file_read ON public.form_submission_revision_file
  USING (CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN EXISTS (SELECT 1 FROM public.form_submission_revision r WHERE r.id = form_submission_revision_file.revision_id) WHEN 'CLIENT_CONTACT' THEN EXISTS (SELECT 1 FROM public.form_submission_revision r WHERE r.id = form_submission_revision_file.revision_id) ELSE false END);

ALTER POLICY form_template_isolation ON public.form_template
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY gwg_beneficial_owner_isolation ON public.gwg_beneficial_owner
  USING ((EXISTS ( SELECT 1
   FROM public.gwg_check gc
  WHERE ((gc.id = gwg_beneficial_owner.gwg_check_id) AND (gc.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.gwg_check gc
  WHERE ((gc.id = gwg_beneficial_owner.gwg_check_id) AND (gc.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY gwg_check_isolation ON public.gwg_check
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY gwg_id_document_isolation ON public.gwg_id_document
  USING ((EXISTS ( SELECT 1
   FROM public.gwg_check gc
  WHERE ((gc.id = gwg_id_document.gwg_check_id) AND (gc.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.gwg_check gc
  WHERE ((gc.id = gwg_id_document.gwg_check_id) AND (gc.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY gwg_object_lock_extension_isolation ON public.gwg_object_lock_extension
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY gwg_onboarding_draft_isolation ON public.gwg_onboarding_draft
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY gwg_invite_isolation ON public.gwg_onboarding_invite
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY gwg_person_anchor_isolation ON public.gwg_person_anchor
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY gwg_person_link_isolation ON public.gwg_person_link
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY gwg_representative_isolation ON public.gwg_representative
  USING ((EXISTS ( SELECT 1
   FROM public.gwg_check gc
  WHERE ((gc.id = gwg_representative.gwg_check_id) AND (gc.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.gwg_check gc
  WHERE ((gc.id = gwg_representative.gwg_check_id) AND (gc.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY gwg_structure_binding_create ON public.gwg_structure_binding
  WITH CHECK (((created_by = (SELECT app.current_actor_id())) AND ((SELECT app.current_actor_type()) = 'STAFF'::text) AND app.gwg_structure_binding_allowed(tenant_id, client_id, gwg_check_id, structure_version_id) AND (NOT (EXISTS ( SELECT 1
   FROM (public.mandate_structure_node node
     JOIN public.client linked ON ((linked.id = node.linked_client_id)))
  WHERE ((node.version_id = gwg_structure_binding.structure_version_id) AND (linked.anonymized_at IS NOT NULL)))))));

ALTER POLICY inbound_mailbox_access ON public.inbound_mailbox
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE (SELECT app.staff_has_permission('INBOUND_MAIL_MANAGE')) END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE (SELECT app.staff_has_permission('INBOUND_MAIL_MANAGE')) END);

ALTER POLICY inbound_message_access ON public.inbound_message
  USING (EXISTS (SELECT 1 FROM public.inbound_mailbox b WHERE b.id = inbound_message.mailbox_id) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE (SELECT app.staff_has_permission('INBOUND_MAIL_MANAGE')) AND app.inbound_message_staff_visible((SELECT app.current_tenant_id()), (SELECT app.current_actor_id()), id) END)
  WITH CHECK (EXISTS (SELECT 1 FROM public.inbound_mailbox b WHERE b.id = inbound_message.mailbox_id) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END);

ALTER POLICY invoice_isolation ON public.invoice
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY invoice_category_isolation ON public.invoice_category
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY invoice_number_seq_isolation ON public.invoice_number_seq
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY invoice_position_isolation ON public.invoice_position
  USING ((EXISTS ( SELECT 1
   FROM public.invoice i
  WHERE ((i.id = invoice_position.invoice_id) AND (i.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.invoice i
  WHERE ((i.id = invoice_position.invoice_id) AND (i.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY kb_article_isolation ON public.kb_article
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY kb_attachment_isolation ON public.kb_attachment
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY kb_category_isolation ON public.kb_category
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY magic_link_isolation ON public.magic_link
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY mail_outbox_isolation ON public.mail_outbox
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY mandate_artifact_insert ON public.mandate_artifact
  WITH CHECK ((((SELECT app.current_actor_type()) = 'STAFF'::text) AND (created_by = (SELECT app.current_actor_id())) AND app.mandate_artifact_row_allowed(tenant_id, client_id, kind, structure_version_id, requires_payroll_access)));

ALTER POLICY mandate_artifact_update ON public.mandate_artifact
  USING (app.mandate_artifact_row_allowed(tenant_id, client_id, kind, structure_version_id, requires_payroll_access))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY mandate_offboarding_isolation ON public.mandate_offboarding
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY mandate_offboarding_document_isolation ON public.mandate_offboarding_document
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY mandate_structure_edge_isolation ON public.mandate_structure_edge
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY mandate_structure_node_isolation ON public.mandate_structure_node
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY mandate_structure_version_isolation ON public.mandate_structure_version
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY n8n_callback_receipt_isolation ON public.n8n_callback_receipt
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY n8n_connection_isolation ON public.n8n_connection
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY n8n_delivery_isolation ON public.n8n_delivery
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY n8n_event_subscription_isolation ON public.n8n_event_subscription
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY n8n_outbox_isolation ON public.n8n_outbox
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) OR (tenant_id IS NULL)));

ALTER POLICY n8n_webhook_endpoint_isolation ON public.n8n_webhook_endpoint
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY notification_delete ON public.notification
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true WHEN 'STAFF' THEN (SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id())) AND (staff_id IS NULL OR staff_id = (SELECT app.current_actor_id())) AND CASE
      WHEN client_id IS NULL THEN app.notification_neutral_scope_is_valid(tenant_id, resource_type, resource_id)
      ELSE CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND app.notification_resource_matches_client(tenant_id, resource_type, resource_id, client_id) END ELSE false END);

ALTER POLICY notification_insert ON public.notification
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true WHEN 'STAFF' THEN (SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id())) AND (staff_id IS NULL OR staff_id = (SELECT app.current_actor_id())) AND CASE
      WHEN client_id IS NULL THEN app.notification_neutral_scope_is_valid(tenant_id, resource_type, resource_id)
      ELSE CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = notification.client_id) AND app.notification_resource_matches_client(tenant_id, resource_type, resource_id, client_id) END ELSE false END);

ALTER POLICY notification_portal_inbox_permission ON public.notification
  USING (kind <> 'PORTAL_INBOX_ACTIVITY'::public.notification_kind OR CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE staff_id = (SELECT app.current_actor_id()) AND client_id IS NOT NULL AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END END)
  WITH CHECK (kind <> 'PORTAL_INBOX_ACTIVITY'::public.notification_kind OR CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE client_id IS NOT NULL AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = notification.client_id) END);

ALTER POLICY notification_risk_research_scope ON public.notification
  USING (
CASE
    WHEN ((resource_type = 'risk_research_result'::text) AND ((SELECT app.current_actor_type()) = 'STAFF'::text)) THEN app.risk_research_notification_visible(tenant_id, resource_id, staff_id)
    ELSE true
END)
  WITH CHECK (
CASE
    WHEN ((resource_type = 'risk_research_result'::text) AND ((SELECT app.current_actor_type()) = 'STAFF'::text)) THEN app.risk_research_notification_visible(tenant_id, resource_id, staff_id)
    ELSE true
END);

-- Der Kanzleivergleich bleibt hier ohne SELECT: Damit liest der Planer offene Hinweise
-- in der Reihenfolge des Index und endet an der Grenze der Liste, statt alle zu sortieren
-- (notification-read-cost-db.test.ts).
ALTER POLICY notification_select ON public.notification
  USING (tenant_id = app.current_tenant_id() AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true WHEN 'STAFF' THEN (SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id())) AND (staff_id IS NULL OR staff_id = (SELECT app.current_actor_id())) AND CASE
      WHEN client_id IS NULL THEN app.notification_neutral_scope_is_valid(tenant_id, resource_type, resource_id)
      ELSE CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND app.notification_resource_matches_client(tenant_id, resource_type, resource_id, client_id) END ELSE false END);

ALTER POLICY notification_update ON public.notification
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true WHEN 'STAFF' THEN (SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id())) AND (staff_id IS NULL OR staff_id = (SELECT app.current_actor_id())) AND CASE
      WHEN client_id IS NULL THEN app.notification_neutral_scope_is_valid(tenant_id, resource_type, resource_id)
      ELSE CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND app.notification_resource_matches_client(tenant_id, resource_type, resource_id, client_id) END ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true WHEN 'STAFF' THEN (SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id())) AND (staff_id IS NULL OR staff_id = (SELECT app.current_actor_id())) AND CASE
      WHEN client_id IS NULL THEN app.notification_neutral_scope_is_valid(tenant_id, resource_type, resource_id)
      ELSE CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = notification.client_id) AND app.notification_resource_matches_client(tenant_id, resource_type, resource_id, client_id) END ELSE false END);

ALTER POLICY notification_read_self_insert ON public.notification_read
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'STAFF'::text) AND (staff_id = (SELECT app.current_actor_id())) AND (EXISTS ( SELECT 1
   FROM public.notification shared
  WHERE ((shared.id = notification_read.notification_id) AND (shared.tenant_id = (SELECT app.current_tenant_id())) AND (shared.staff_id IS NULL))))));

ALTER POLICY notification_read_self_select ON public.notification_read
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'STAFF'::text) AND (staff_id = (SELECT app.current_actor_id()))));

ALTER POLICY payroll_attachment_employer_insert ON public.payroll_attachment
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]) AND audience = 'EMPLOYER'::text AND uploaded_by = (SELECT app.current_actor_id()));

ALTER POLICY payroll_attachment_employer_read ON public.payroll_attachment
  USING (intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]) AND audience = 'EMPLOYER'::text AND uploaded_by = (SELECT app.current_actor_id()));

ALTER POLICY payroll_attachment_employer_update ON public.payroll_attachment
  USING (intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]) AND audience = 'EMPLOYER'::text AND uploaded_by = (SELECT app.current_actor_id()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]) AND audience = 'EMPLOYER'::text AND uploaded_by = (SELECT app.current_actor_id()));

ALTER POLICY payroll_attachment_staff ON public.payroll_attachment
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_attachment.intake_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_attachment.intake_id));

ALTER POLICY payroll_employee_data_staff ON public.payroll_employee_data
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_employee_data.intake_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_employee_data.intake_id));

ALTER POLICY payroll_employee_invite_staff ON public.payroll_employee_invite
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_employee_invite.intake_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_employee_invite.intake_id));

ALTER POLICY payroll_invite_employer ON public.payroll_employee_invite
  USING (intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]));

ALTER POLICY payroll_employer_grant_staff ON public.payroll_employer_grant
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_employer_grant.intake_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_employer_grant.intake_id));

ALTER POLICY payroll_grant_employer_read ON public.payroll_employer_grant
  USING (tenant_id = (SELECT app.current_tenant_id()) AND contact_id = (SELECT app.current_actor_id()) AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]));

ALTER POLICY payroll_export_staff ON public.payroll_export
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_export.intake_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_export.intake_id));

ALTER POLICY payroll_external_task_staff ON public.payroll_external_task
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_external_task.intake_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_external_task.intake_id));

ALTER POLICY payroll_session_staff ON public.payroll_guest_session
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_employee_invite v WHERE v.id = payroll_guest_session.invite_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_employee_invite v WHERE v.id = payroll_guest_session.invite_id));

ALTER POLICY payroll_intake_employer_read ON public.payroll_intake
  USING (id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]));

ALTER POLICY payroll_intake_employer_update ON public.payroll_intake
  USING (id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]))
  WITH CHECK (id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[]));

ALTER POLICY payroll_intake_staff ON public.payroll_intake
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = payroll_intake.client_id));

ALTER POLICY payroll_revision_staff ON public.payroll_revision
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_revision.intake_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PAYROLL_MANAGE')) AND EXISTS (SELECT 1 FROM public.payroll_intake i WHERE i.id = payroll_revision.intake_id));

ALTER POLICY pending_binder_tenant ON public.pending_binder
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY phone_note_isolation ON public.phone_note
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY portal_inbox_attachment_contact_insert ON public.portal_inbox_attachment
  WITH CHECK (batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[]));

ALTER POLICY portal_inbox_attachment_contact_select ON public.portal_inbox_attachment
  USING (batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[]) OR (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND message_id IS NOT NULL
  AND scan_status = 'CLEAN'::public.portal_inbox_attachment_scan_status
  AND decision = ANY (ARRAY['PENDING_REVIEW'::public.portal_inbox_attachment_decision, 'ACCEPTED'::public.portal_inbox_attachment_decision])
  AND app.portal_inbox_consumed_batch(batch_id, tenant_id, client_id)));

ALTER POLICY portal_inbox_attachment_contact_update ON public.portal_inbox_attachment
  USING (batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[]))
  WITH CHECK (batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[]));

ALTER POLICY portal_inbox_attachment_staff_select ON public.portal_inbox_attachment
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END);

ALTER POLICY portal_inbox_attachment_staff_update ON public.portal_inbox_attachment
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = portal_inbox_attachment.client_id));

ALTER POLICY portal_inbox_attachment_system ON public.portal_inbox_attachment
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END);

ALTER POLICY portal_inbox_message_contact_insert ON public.portal_inbox_message
  WITH CHECK (author_type = 'CLIENT_CONTACT'::public.portal_inbox_author_type AND author_id = (SELECT app.current_actor_id()) AND tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()));

ALTER POLICY portal_inbox_message_contact_select ON public.portal_inbox_message
  USING (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()));

ALTER POLICY portal_inbox_message_staff_insert ON public.portal_inbox_message
  WITH CHECK (author_type = 'STAFF'::public.portal_inbox_author_type AND author_id = (SELECT app.current_actor_id()) AND tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = portal_inbox_message.client_id));

ALTER POLICY portal_inbox_message_staff_select ON public.portal_inbox_message
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END);

ALTER POLICY portal_inbox_message_system ON public.portal_inbox_message
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END);

ALTER POLICY portal_inbox_read_contact_insert ON public.portal_inbox_read
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND contact_id = (SELECT app.current_actor_id()));

ALTER POLICY portal_inbox_read_contact_select ON public.portal_inbox_read
  USING (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND contact_id = (SELECT app.current_actor_id()));

ALTER POLICY portal_inbox_read_contact_update ON public.portal_inbox_read
  USING (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND contact_id = (SELECT app.current_actor_id()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND contact_id = (SELECT app.current_actor_id()));

ALTER POLICY portal_inbox_read_staff_select ON public.portal_inbox_read
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END);

ALTER POLICY portal_inbox_read_system ON public.portal_inbox_read
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END);

ALTER POLICY portal_inbox_thread_contact_insert ON public.portal_inbox_thread
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND created_by_contact_id = (SELECT app.current_actor_id()));

ALTER POLICY portal_inbox_thread_contact_select ON public.portal_inbox_thread
  USING (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()));

ALTER POLICY portal_inbox_thread_staff_select ON public.portal_inbox_thread
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END);

ALTER POLICY portal_inbox_thread_staff_update ON public.portal_inbox_thread
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = portal_inbox_thread.client_id));

ALTER POLICY portal_inbox_thread_system ON public.portal_inbox_thread
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END);

ALTER POLICY portal_inbox_batch_contact_insert ON public.portal_inbox_upload_batch
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND created_by_contact_id = (SELECT app.current_actor_id()) AND status = 'OPEN'::public.portal_inbox_upload_batch_status);

ALTER POLICY portal_inbox_batch_contact_select ON public.portal_inbox_upload_batch
  USING (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND created_by_contact_id = (SELECT app.current_actor_id()));

ALTER POLICY portal_inbox_batch_contact_update ON public.portal_inbox_upload_batch
  USING (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND created_by_contact_id = (SELECT app.current_actor_id()) AND status = 'OPEN'::public.portal_inbox_upload_batch_status)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND client_id = (SELECT app.contact_inbox_client_id()) AND created_by_contact_id = (SELECT app.current_actor_id()));

ALTER POLICY portal_inbox_batch_staff_select ON public.portal_inbox_upload_batch
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE')) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END);

ALTER POLICY portal_inbox_batch_system ON public.portal_inbox_upload_batch
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true ELSE false END);

ALTER POLICY power_of_attorney_isolation ON public.power_of_attorney
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY request_isolation ON public.request
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY request_internal_comment_tenant ON public.request_internal_comment
  USING ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.request r
  WHERE ((r.id = request_internal_comment.request_id) AND (r.tenant_id = (SELECT app.current_tenant_id())))))))
  WITH CHECK ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM public.request r
  WHERE ((r.id = request_internal_comment.request_id) AND (r.tenant_id = (SELECT app.current_tenant_id())))))));

ALTER POLICY request_response_isolation ON public.request_response
  USING ((EXISTS ( SELECT 1
   FROM public.request r
  WHERE ((r.id = request_response.request_id) AND (r.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.request r
  WHERE ((r.id = request_response.request_id) AND (r.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY request_template_isolation ON public.request_template
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY risk_analysis_isolation ON public.risk_analysis
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY risk_los_ziehung_isolation ON public.risk_los_ziehung
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY risk_marking_isolation ON public.risk_marking
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY risk_prompt_template_isolation ON public.risk_prompt_template
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY risk_research_request_isolation ON public.risk_research_request
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY risk_research_result_isolation ON public.risk_research_result
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY rss_feed_isolation ON public.rss_feed
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY sanctions_snapshot_insert ON public.sanctions_snapshot
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND (((SELECT app.current_actor_type()) = 'SYSTEM'::text) OR (((SELECT app.current_actor_type()) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM (public.staff_user s
     JOIN public.staff_role r ON ((r.staff_user_id = s.id)))
  WHERE ((s.id = (SELECT app.current_actor_id())) AND (s.tenant_id = sanctions_snapshot.tenant_id) AND s.active AND (r.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name])))))))));

ALTER POLICY sanctions_snapshot_select ON public.sanctions_snapshot
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true WHEN 'STAFF' THEN (SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id())) ELSE false END);

ALTER POLICY sanctions_source_state_insert ON public.sanctions_source_state
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND (((SELECT app.current_actor_type()) = 'SYSTEM'::text) OR (((SELECT app.current_actor_type()) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM (public.staff_user s
     JOIN public.staff_role r ON ((r.staff_user_id = s.id)))
  WHERE ((s.id = (SELECT app.current_actor_id())) AND (s.tenant_id = sanctions_source_state.tenant_id) AND s.active AND (r.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name])))))))));

ALTER POLICY sanctions_source_state_select ON public.sanctions_source_state
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN true WHEN 'STAFF' THEN (SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id())) ELSE false END);

ALTER POLICY sanctions_source_state_update ON public.sanctions_source_state
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (((SELECT app.current_actor_type()) = 'SYSTEM'::text) OR (((SELECT app.current_actor_type()) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM (public.staff_user s
     JOIN public.staff_role r ON ((r.staff_user_id = s.id)))
  WHERE ((s.id = (SELECT app.current_actor_id())) AND (s.tenant_id = sanctions_source_state.tenant_id) AND s.active AND (r.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name])))))))))
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND (((SELECT app.current_actor_type()) = 'SYSTEM'::text) OR (((SELECT app.current_actor_type()) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM (public.staff_user s
     JOIN public.staff_role r ON ((r.staff_user_id = s.id)))
  WHERE ((s.id = (SELECT app.current_actor_id())) AND (s.tenant_id = sanctions_source_state.tenant_id) AND s.active AND (r.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name])))))))));

ALTER POLICY screening_review_insert ON public.screening_review
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND created_by = (SELECT app.current_actor_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = screening_review.client_id) ELSE false END);

ALTER POLICY screening_review_select ON public.screening_review
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END);

ALTER POLICY screening_run_insert ON public.screening_run
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'SYSTEM' THEN created_by IS NULL WHEN 'STAFF' THEN created_by = (SELECT app.current_actor_id()) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = screening_run.client_id) ELSE false END);

ALTER POLICY screening_run_select ON public.screening_run
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END);

ALTER POLICY service_provider_isolation ON public.service_provider
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY staff_bookmark_isolation ON public.staff_bookmark
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY staff_note_isolation ON public.staff_note
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY staff_permission_isolation ON public.staff_permission
  USING ((EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = staff_permission.staff_user_id) AND (su.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY staff_role_isolation ON public.staff_role
  USING ((EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = staff_role.staff_user_id) AND (su.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.staff_user su
  WHERE ((su.id = staff_role.staff_user_id) AND (su.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY staff_skill_isolation ON public.staff_skill
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY staff_skill_assignment_isolation ON public.staff_skill_assignment
  USING ((EXISTS ( SELECT 1
   FROM public.staff_user s
  WHERE ((s.id = staff_skill_assignment.staff_id) AND (s.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.staff_user s
  WHERE ((s.id = staff_skill_assignment.staff_id) AND (s.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY staff_step_up_grant_self ON public.staff_step_up_grant
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'STAFF'::text) AND (staff_user_id = (SELECT app.current_actor_id()))))
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'STAFF'::text) AND (staff_user_id = (SELECT app.current_actor_id()))));

ALTER POLICY staff_user_isolation ON public.staff_user
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY stbvv_quote_insert ON public.stbvv_quote
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND created_by = (SELECT app.current_actor_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = stbvv_quote.client_id) ELSE false END);

ALTER POLICY stbvv_quote_invoice_permission ON public.stbvv_quote
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.staff_user s
  WHERE ((s.id = (SELECT app.current_actor_id())) AND (s.tenant_id = stbvv_quote.tenant_id) AND s.active AND ((EXISTS ( SELECT 1
           FROM public.staff_role r
          WHERE ((r.staff_user_id = s.id) AND (r.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name]))))) OR (EXISTS ( SELECT 1
           FROM public.staff_permission p
          WHERE ((p.staff_user_id = s.id) AND (p.permission = 'INVOICE_MANAGE'::public.staff_permission_name)))))))));

ALTER POLICY stbvv_quote_select ON public.stbvv_quote
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END);

ALTER POLICY stbvv_quote_export_insert ON public.stbvv_quote_export
  WITH CHECK (((tenant_id = (SELECT app.current_tenant_id())) AND (((SELECT app.current_actor_type()) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM (public.stbvv_quote q
     JOIN public.invoice i ON ((i.id = stbvv_quote_export.invoice_id)))
  WHERE ((q.id = stbvv_quote_export.quote_id) AND (q.tenant_id = stbvv_quote_export.tenant_id) AND (i.tenant_id = q.tenant_id) AND (i.client_id = q.client_id)))))));

ALTER POLICY stbvv_quote_export_invoice_permission ON public.stbvv_quote_export
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.staff_user s
  WHERE ((s.id = (SELECT app.current_actor_id())) AND (s.tenant_id = stbvv_quote_export.tenant_id) AND s.active AND ((EXISTS ( SELECT 1
           FROM public.staff_role r
          WHERE ((r.staff_user_id = s.id) AND (r.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name]))))) OR (EXISTS ( SELECT 1
           FROM public.staff_permission p
          WHERE ((p.staff_user_id = s.id) AND (p.permission = 'INVOICE_MANAGE'::public.staff_permission_name)))))))));

ALTER POLICY stbvv_quote_export_select ON public.stbvv_quote_export
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (((SELECT app.current_actor_type()) = 'SYSTEM'::text) OR (((SELECT app.current_actor_type()) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM (public.stbvv_quote q
     JOIN public.invoice i ON ((i.id = stbvv_quote_export.invoice_id)))
  WHERE ((q.id = stbvv_quote_export.quote_id) AND (q.tenant_id = stbvv_quote_export.tenant_id) AND (i.tenant_id = q.tenant_id) AND (i.client_id = q.client_id))))))));

ALTER POLICY storage_orphan_tenant ON public.storage_orphan
  USING ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (tenant_id = (SELECT app.current_tenant_id()))))
  WITH CHECK ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (tenant_id = (SELECT app.current_tenant_id()))));

ALTER POLICY tax_deadline_isolation ON public.tax_deadline
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY tax_deadline_notification_history_select ON public.tax_deadline_notification_history
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND ((SELECT app.current_actor_type()) = 'STAFF'::text) AND (EXISTS ( SELECT 1
   FROM (public.staff_user staff
     JOIN public.staff_role role ON ((role.staff_user_id = staff.id)))
  WHERE ((staff.id = (SELECT app.current_actor_id())) AND (staff.tenant_id = tax_deadline_notification_history.tenant_id) AND (staff.active = true) AND (role.role = ANY (ARRAY['ADMIN'::public.staff_role_name, 'PARTNER'::public.staff_role_name])))))));

ALTER POLICY tax_filing_isolation ON public.tax_filing
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY tax_notice_isolation ON public.tax_notice
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY tax_schedule_config_isolation ON public.tax_schedule_config
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY tcms_document_reference_isolation ON public.tcms_document_reference
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY tcms_nachricht_zustellung_isolation ON public.tcms_nachricht_zustellung
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY tcms_portal_report_isolation ON public.tcms_portal_report
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY tcms_systemakteur_isolation ON public.tcms_systemakteur
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY tenant_self_read ON public.tenant
  USING ((id = (SELECT app.current_tenant_id())));

ALTER POLICY tenant_setting_isolation ON public.tenant_setting
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY time_entry_isolation ON public.time_entry
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY vacation_request_isolation ON public.vacation_request
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY vdb_record_isolation ON public.vdb_record
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY workflow_dependency_isolation ON public.workflow_dependency
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY wf_email_recipient_tenant ON public.workflow_email_recipient
  USING ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM (public.workflow_item wi
     JOIN public.workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_email_recipient.item_id) AND (wfi.tenant_id = (SELECT app.current_tenant_id())))))))
  WITH CHECK ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (EXISTS ( SELECT 1
   FROM (public.workflow_item wi
     JOIN public.workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_email_recipient.item_id) AND (wfi.tenant_id = (SELECT app.current_tenant_id())))))));

ALTER POLICY workflow_instance_isolation ON public.workflow_instance
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY wf_instance_member_tenant ON public.workflow_instance_member
  USING ((EXISTS ( SELECT 1
   FROM public.workflow_instance wfi
  WHERE ((wfi.id = workflow_instance_member.instance_id) AND (wfi.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.workflow_instance wfi
  WHERE ((wfi.id = workflow_instance_member.instance_id) AND (wfi.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY workflow_item_isolation ON public.workflow_item
  USING ((EXISTS ( SELECT 1
   FROM public.workflow_instance i
  WHERE ((i.id = workflow_item.instance_id) AND (i.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.workflow_instance i
  WHERE ((i.id = workflow_item.instance_id) AND (i.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY wf_item_comment_tenant ON public.workflow_item_comment
  USING ((EXISTS ( SELECT 1
   FROM (public.workflow_item wi
     JOIN public.workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_item_comment.item_id) AND (wfi.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.workflow_item wi
     JOIN public.workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_item_comment.item_id) AND (wfi.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY wf_n8n_dispatch_tenant ON public.workflow_n8n_dispatch
  USING ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (tenant_id = (SELECT app.current_tenant_id())) AND (EXISTS ( SELECT 1
   FROM (public.workflow_item wi
     JOIN public.workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_n8n_dispatch.item_id) AND (wfi.tenant_id = workflow_n8n_dispatch.tenant_id))))))
  WITH CHECK ((((SELECT app.current_actor_type()) = ANY (ARRAY['STAFF'::text, 'SYSTEM'::text])) AND (tenant_id = (SELECT app.current_tenant_id())) AND (EXISTS ( SELECT 1
   FROM (public.workflow_item wi
     JOIN public.workflow_instance wfi ON ((wfi.id = wi.instance_id)))
  WHERE ((wi.id = workflow_n8n_dispatch.item_id) AND (wfi.tenant_id = workflow_n8n_dispatch.tenant_id))))));

ALTER POLICY workflow_step_isolation ON public.workflow_step
  USING ((EXISTS ( SELECT 1
   FROM public.workflow_template t
  WHERE ((t.id = workflow_step.template_id) AND (t.tenant_id = (SELECT app.current_tenant_id()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.workflow_template t
  WHERE ((t.id = workflow_step.template_id) AND (t.tenant_id = (SELECT app.current_tenant_id()))))));

ALTER POLICY workflow_template_isolation ON public.workflow_template
  USING ((tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((tenant_id = (SELECT app.current_tenant_id())));

ALTER POLICY campaign_staff ON public.year_end_campaign
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN (SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id())) ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN (SELECT app.notification_staff_actor_is_active(app.current_tenant_id(), app.current_actor_id())) ELSE false END);

ALTER POLICY campaign_entry_staff ON public.year_end_campaign_entry
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END ELSE false END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND CASE (SELECT app.current_actor_type()) WHEN 'STAFF' THEN CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = year_end_campaign_entry.client_id) ELSE false END);

COMMIT;
