// =============================================================================
// Rechte der Datenbankrolle taxtronik_portal: die eine Quelle.
// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
//
// `portalrolle-rechte.test.ts` vergleicht diese Listen in beide Richtungen mit dem Katalog
// der Datenbank. Ein neues Recht kommt mit einer Migration und einem Eintrag hier; welche
// Zeilen der Kontakt damit erreicht, bestimmen die Policies.
//
// Spaltenlisten sind abschließend: Eine neue Spalte bleibt zu, bis sie hier steht. Prisma
// liest ohne `select` alle Spalten; bei einer Tabelle mit Leseliste braucht jeder Aufruf aus
// dem Portal deshalb ein `select`. Geschrieben wird in die Tabelle selbst, und deren Inhalte
// liest das Portal nicht: `create` und `update` nennen dort `select: { id: true }`, Bedingungen
// von `updateMany` nur Spalten aus `t`.
// =============================================================================

/** Alle Spalten oder die genannten. */
export type Spalten = '*' | readonly string[];

/**
 * r lesen über die Sicht im Schema `portal`, t lesen an der Tabelle, a anlegen, w ändern. Was
 * unter t steht, lässt sich auch an fremden Zeilen ausfragen (ADR 0027); dort steht nur, was
 * Schreibwege, Zeilensperren und ihre Trigger und Policies brauchen, und nie ein Inhalt.
 * Gelöscht wird über Funktionen: DELETE erlaubt jede Tabellensperre.
 */
export interface Portalrecht {
  r?: Spalten;
  t?: readonly string[];
  a?: Spalten;
  w?: Spalten;
}

const s = (text: TemplateStringsArray): string[] => text.join('').trim().split(/\s+/);

export const PORTALRECHTE: Record<string, Portalrecht> = {
  // Ohne Kanzleivermerke, Nummern der Kanzlei und Betriebsmerker.
  client: {
    r: s`
      id tenant_id name allow_active street postal_code city country_iso vat_id
      invoice_email mandate_ended_at anonymized_at
    `,
    t: s`id tenant_id`,
  },
  // Ändern nur Benachrichtigung und Darstellung; Name und Adresse ändert die Kanzlei.
  client_contact: {
    r: s`
      id tenant_id client_id email full_name active notifications_enabled
      ical_token_version accessible_display accessible_display_font_size
      accessible_display_spacing accessible_display_contrast
      accessible_display_reduce_motion
    `,
    t: s`id tenant_id client_id`,
    w: s`
      updated_at notifications_enabled accessible_display accessible_display_font_size
      accessible_display_spacing accessible_display_contrast
      accessible_display_reduce_motion
    `,
  },
  // `note` ist ein Vermerk der Kanzlei.
  client_consent: {
    r: s`id client_id notice_version notice_snapshot consents signed_by_contact created_at`,
    t: s`id`,
    a: s`
      tenant_id client_id notice_version notice_snapshot consents source
      signed_by_name signed_by_contact is_revocation note created_at
    `,
  },
  // `notified_contact_email` nennt einen anderen Kontakt.
  client_handover: {
    r: s`id client_id label contents status received_at ready_at picked_up_at`,
  },
  client_master_change_request: {
    r: s`id client_id fields status created_at decision_note`,
    t: s`id`,
    a: s`tenant_id client_id contact_id fields note status created_at`,
  },
  client_tax_registration: {
    r: '*',
  },
  tenant: {
    r: s`id name`,
  },
  // Eigene Einträge (Policy audit_log_isolation); neue schreibt app.audit_record.
  audit_log: {
    r: s`id tenant_id action resource_type resource_id after`,
  },
  // Ohne Löschgrund, Ablage, Zuständigkeit und Vertraulichkeitsvermerk der Kanzlei.
  document: {
    r: s`
      id tenant_id client_id title classification mime_type retention_until created_at
      deleted_at shared_with_client_at gwg_onboarding_invite_id
      gwg_destruction_requested_at gwg_destroyed_at form_submission_id form_field_key
      requires_payroll_access
    `,
    t: s`
      id tenant_id classification form_submission_id origin
    `,
    a: s`
      tenant_id client_id title classification mime_type created_at updated_at
      shared_with_client_at form_submission_id form_field_key requires_payroll_access
      has_mandate_artifact origin vertraulich
    `,
    w: s`title updated_at`,
  },
  // Ergebnis der Virenprüfung, Fassung im Speicher und Sperre trägt der Worker ein.
  document_version: {
    r: '*',
    t: s`id`,
    a: s`
      document_id version_no storage_bucket storage_key sha256 size_bytes immutable
      scan_status created_by_id created_at pdf_page_count mime_type
    `,
  },
  fibu_document_reference: {
    r: s`
      id tenant_id client_id document_id fibu_subject fibu_ablageklasse fibu_bezug_art
      fibu_bezug_id fibu_angenommen_am created_at released_at release_reason von_art
      uebergabe_grund uebergabe_versuche fibu_geprueft_am erledigt_am
      uebergabe_abgewiesen uebergabe_hinweis
    `,
    t: s`id`,
    a: s`
      tenant_id client_id document_id document_version_id sha256 fibu_subject
      fibu_beleg_zweck created_by created_at von_art von_id uebergabe_versuche
    `,
  },
  tcms_document_reference: {
    r: s`
      id tenant_id client_id document_id created_by created_at released_at
      tcms_subject tcms_event_id tcms_report_key
    `,
    t: s`
      id tenant_id client_id created_by tcms_report_key released_at tcms_subject
      tcms_execution_id tcms_evidence_id tcms_event_id
    `,
    a: s`
      tenant_id client_id document_id document_version_id sha256 tcms_execution_id
      created_by created_at tcms_subject tcms_report_key
    `,
    w: s`tcms_evidence_id released_at released_by release_reason tcms_event_id`,
  },
  tcms_portal_report: {
    r: s`
      id tenant_id client_id contact_id idempotency_key payload_enc sent_at
      lease_until attempts last_attempt_at created_at
    `,
    t: s`id tenant_id client_id contact_id lease_token lease_until attempts sent_at`,
    a: s`
      id tenant_id client_id contact_id idempotency_key lease_until attempts
      created_at lease_token
    `,
    w: s`payload_enc sent_at lease_until attempts last_attempt_at lease_token`,
  },
  appointment: {
    r: s`id owner_staff_id client_id kind status title location starts_at ends_at`,
  },
  appointment_request: {
    r: s`
      id client_id preferred_staff_id subject proposed_slots status accepted_slot
      accepted_appointment_id rejection_reason created_at
    `,
    t: s`id client_id status`,
    a: s`
      tenant_id client_id created_by_contact preferred_staff_id subject notes
      proposed_slots status created_at updated_at
    `,
    w: s`status decided_at updated_at`,
  },
  request: {
    r: s`
      id tenant_id client_id title description priority status due_at created_by_staff
      created_at form_submission_id linked_gwg_id_document_id tax_deadline_id
    `,
    t: s`id tenant_id client_id status`,
    w: s`status updated_at`,
  },
  request_response: {
    r: '*',
    t: s`id`,
    a: s`request_id author_type author_id message document_id created_at`,
  },
  client_interaction: {
    r: s`
      id client_id contact_id kind source_id revision request_id snapshot status
      response message expires_at created_at
    `,
    t: s`id contact_id status expires_at`,
    w: s`status response message responded_at`,
  },
  // Prüfvermerke der Kanzlei bleiben zu.
  form_submission: {
    r: s`
      id tenant_id client_id request_id status name answers submitted_at
      created_by_staff created_at schema_snapshot answer_progress_at
      answer_progress_filled answer_progress_total answer_progress_required_filled
      answer_progress_required_total
    `,
    t: s`id client_id status`,
    w: s`
      status answers submitted_by_contact submitted_at updated_at answer_progress_at
      answer_progress_filled answer_progress_total answer_progress_required_filled
      answer_progress_required_total
    `,
  },
  form_submission_revision: {
    r: s`id submission_id sequence schema_snapshot answers submitted_at`,
  },
  form_submission_revision_file: {
    r: '*',
  },
  // Ohne Notizen, Kategorie und Buchungsfelder der Kanzlei.
  invoice: {
    r: s`
      id client_id number issue_date due_date status subject total_amount sent_at
      document_id storno_of_id
    `,
  },
  // `internal_note` bleibt zu.
  tax_filing: {
    r: s`
      id client_id kind period filing_date expected_assessed expected_prepaid
      expected_refund expected_pay client_note document_id shared_with_client
      shared_at
    `,
  },
  // Nur, was die Steuerübersicht und die Bescheid-Rückfrage brauchen; Fristnotizen bleiben zu.
  tax_notice: {
    r: s`
      id notice_date appeal_deadline status assessed_amount refund_amount pay_amount
      document_id updated_at filing_id date_basis deadline_calculation_status
      manual_review_required
    `,
  },
  bwa_period: {
    r: s`id client_id period_type period_key from_date to_date source`,
    t: s`id`,
  },
  bwa_position: {
    r: s`id period_id number amount`,
  },
  bwa_plan: {
    r: '*',
    t: s`id created_by_type`,
    a: s`
      tenant_id client_id name year base_period_id notes status created_by
      created_by_type created_at updated_at updated_by updated_by_type
    `,
    w: s`name notes status updated_at updated_by updated_by_type`,
  },
  bwa_plan_line: {
    r: '*',
    t: s`plan_id`,
    a: s`plan_id axis amount note`,
  },
  client_assistance_case: {
    r: '*',
    t: s`id tenant_id client_id`,
    a: s`
      tenant_id client_id kind title schema_snapshot answers revision status
      source_document_version_id source_hash confirmed_at submitted_by_contact
      reviewed_by_staff review_note created_at updated_at
    `,
    w: s`
      answers revision status source_document_version_id source_hash confirmed_at
      submitted_by_contact reviewed_by_staff review_note updated_at
      external_document_version_id external_document_hash
    `,
  },
  client_assistance_revision: {
    r: '*',
    t: s`id`,
    a: s`
      case_id revision answers status actor_id actor_type occurred_at snapshot
      snapshot_hash source_version_id external_version_id
    `,
  },
  client_assistance_output: {
    r: '*',
    t: s`id`,
    a: s`
      revision_id format generator_version snapshot_hash manifest status created_by
      actor_type created_at
    `,
    w: s`document_version_id output_hash status`,
  },
  payroll_intake: {
    r: '*',
    t: s`id`,
    w: s`employer_answers revision status employer_confirmed_at`,
  },
  payroll_employer_grant: {},
  // Der Hash wird geschrieben, aber nie gelesen.
  payroll_employee_invite: {
    t: s`id intake_id revoked_at`,
    a: s`tenant_id intake_id token_hash expires_at created_at`,
    w: s`revoked_at`,
  },
  payroll_attachment: {
    r: '*',
    t: s`id`,
    a: s`
      tenant_id intake_id audience uploaded_by revision filename mime_type status
      storage_bucket storage_key sha256 size_bytes created_at
    `,
  },
  portal_inbox_thread: {
    r: s`
      id tenant_id client_id subject topic status attention created_by_contact_id
      assigned_staff_id last_message_at resolved_at
    `,
    t: s`id assigned_staff_id`,
    a: s`
      id tenant_id client_id subject topic status attention created_by_contact_id
      last_message_at created_at updated_at
    `,
  },
  portal_inbox_message: {
    r: '*',
    t: s`id`,
    a: s`tenant_id client_id thread_id author_type author_id body client_mutation_id created_at`,
  },
  portal_inbox_read: {
    r: '*',
    t: s`thread_id contact_id last_read_at`,
    a: '*',
    w: s`last_read_at`,
  },
  portal_inbox_upload_batch: {
    r: s`
      id tenant_id client_id created_by_contact_id purpose target_thread_id status
      expires_at created_at
    `,
    t: s`id tenant_id client_id created_by_contact_id`,
    a: s`
      tenant_id client_id created_by_contact_id purpose target_thread_id status
      created_at updated_at
    `,
    w: s`status manifest_sha256 consumed_at discarded_at updated_at`,
  },
  portal_inbox_attachment: {
    r: s`
      id tenant_id client_id batch_id message_id original_name mime_type
      storage_bucket storage_key storage_version_id sha256 size_bytes scan_status
      decision accepted_document_id rejection_reason position
    `,
    t: s`id message_id`,
    a: s`
      tenant_id client_id batch_id original_name mime_type storage_bucket storage_key
      sha256 size_bytes scan_status decision position created_at updated_at
    `,
    w: s`message_id updated_at`,
  },
};

/** Tabellen ohne jedes Recht. Eine neue Tabelle gehört hierher oder nach PORTALRECHTE. */
export const PORTAL_ZU: readonly string[] = s`
  _prisma_migrations absence audit_anchor audit_anchor_lease audit_archive audit_seal
  audit_verify_checkpoint backup_record client_custom_field_def client_custom_field_value
  client_reminder client_reminder_assignee client_reminder_counter client_reminder_note
  client_reminder_reference client_responsibility deadline_daily_review document_folder
  document_type dsgvo_export dsgvo_request elster_kontoabfrage elster_privacy_acknowledgement
  elster_uebermittlung elster_uebermittlung_ereignis email_template fibu_abholung
  fibu_systemakteur fido_mds_trust_state form_field form_template gwg_beneficial_owner gwg_check
  gwg_id_document gwg_object_lock_extension gwg_onboarding_draft gwg_onboarding_invite
  gwg_person_anchor gwg_person_link gwg_representative gwg_structure_binding inbound_attachment
  inbound_mailbox inbound_message invoice_category invoice_number_seq invoice_position
  kb_article kb_attachment kb_category login_link_request magic_link mail_outbox mandate_artifact
  mandate_artifact_source mandate_offboarding mandate_offboarding_document
  mandate_structure_edge mandate_structure_node mandate_structure_version n8n_callback_receipt
  n8n_connection n8n_delivery n8n_event_subscription n8n_outbox n8n_webhook_endpoint
  notification notification_read payroll_employee_data payroll_export payroll_external_task
  payroll_guest_session payroll_revision pending_binder phone_note poa_signing_code
  portal_session power_of_attorney request_internal_comment request_template risk_analysis risk_los_ziehung
  risk_marking risk_prompt_template risk_research_request risk_research_result rss_feed
  sanctions_snapshot
  sanctions_source_state screening_review screening_run service_provider staff_bookmark
  staff_note staff_permission staff_role staff_skill staff_skill_assignment staff_step_up_grant
  staff_user staff_webauthn_credential stbvv_quote stbvv_quote_export storage_orphan
  tax_deadline tax_deadline_notification_history tax_news_item tax_schedule_config
  tcms_nachricht_zustellung tcms_systemakteur tenant_setting time_entry vacation_request
  vdb_record workflow_dependency workflow_email_recipient workflow_instance
  workflow_instance_member workflow_item workflow_item_comment workflow_n8n_dispatch
  workflow_step workflow_template year_end_campaign year_end_campaign_entry
`;

/** Sequenzen mit USAGE; andere Schlüssel vergibt gen_random_uuid(). */
export const PORTALSEQUENZEN: readonly string[] = [];

/** Ausführbare Funktionen des Schemas app. */
export const PORTALFUNKTIONEN: readonly string[] = [
  // Zeilenschutz: Die Policies rufen sie mit den Rechten der anfragenden Rolle auf.
  'current_tenant_id()',
  'current_actor_id()',
  'current_actor_type()',
  'client_scope()',
  'client_scope_list()',
  'own_client_ids()',
  'own_client_id_set()',
  'staff_has_permission(text)',
  'contact_open_client_id()',
  'contact_inbox_client_id()',
  'contact_open_batch_ids()',
  'contact_submitted_attachment_ids()',
  'contact_payroll_intake_ids()',
  'confidential_document_access(uuid)',
  'contact_full_name()',
  'contact_thread_last_message_at(uuid)',
  'kontakt_speicherort_frei(text, text)',
  'mandate_artifact_document_allowed(uuid, text)',
  'visible_risk_analysis_ids()',
  // Lesen über die Sichten, auch in Triggern ohne SECURITY DEFINER.
  'portal_value(anyelement)',
  'read_schema()',
  // Trigger ohne SECURITY DEFINER rufen sie auf.
  'festschreibung_abweichungen(jsonb, jsonb, text[], text[])',
  'gwg_beleg_sperre(uuid, uuid)',
  'gwg_beleg_zuordnung(uuid, uuid, uuid)',
  'gwg_vernichtung_loest_verweis(jsonb, jsonb)',
  'lock_own_client(uuid, uuid)',
  'lock_referenced_client(uuid, uuid, text)',
  'portal_lock_document(uuid)',
  'retention_until_from_utc(timestamp without time zone, integer)',
  'verweis_sichtbar(text, uuid)',
  // Protokoll: der einzige Weg, einen Eintrag anzuhängen.
  'audit_record(uuid, audit_actor_type, uuid, text, text, text, jsonb, jsonb, inet, text)',
  // Sitzung: Das Geheimnis aus dem Cookie sagt der Datenbank, wer handelt.
  'portal_session_open(text)',
  'portal_session_end(text)',
  // Vor der Sitzung: Anmeldung per Link und Kalenderabo.
  'portal_login_link_request(text, text, text, boolean)',
  'portal_login_link_profiles(text)',
  'portal_login_link_redeem(text, uuid)',
  'portal_calendar(uuid, text, date)',
  // Anzeige und Sperren im angemeldeten Portal.
  'login_page_settings(text)',
  'portal_settings(text[])',
  'portal_profiles()',
  'portal_profile_switch(text, uuid)',
  'portal_request_profile(uuid)',
  'portal_calendar_register(text)',
  'portal_responsible_staff()',
  'portal_staff_names(uuid[])',
  'portal_staff_options()',
  'portal_document_is_poa(uuid)',
  'portal_lock_client()',
  'portal_lock_notice(uuid)',
  'portal_bwa_plan_delete(uuid, boolean)',
  'portal_tcms_report_delete(uuid)',
  'interaction_request(uuid)',
  // Postfach.
  'portal_inbox_attachment_receipts(uuid, uuid)',
  'portal_inbox_contact_search_candidates(text, text, text, text, integer)',
  'portal_inbox_lock_contact_thread(uuid, uuid, uuid)',
  'portal_inbox_question_mail(uuid)',
  'portal_inbox_recipients(uuid)',
  'notify_portal_inbox_activity(uuid, uuid, uuid)',
  // Lohn: Arbeitgeberkontakt und Gastzugang der arbeitnehmenden Person.
  'payroll_capture_authorized_revision(uuid)',
  'payroll_employee_part_started(uuid)',
  'payroll_guest_attachment(text, uuid)',
  'payroll_guest_exchange(text, text)',
  'payroll_guest_logout(text)',
  'payroll_guest_read(text)',
  'payroll_guest_save(text, integer, jsonb, boolean)',
  'payroll_guest_upload_intent(text, jsonb)',
  // Vollmacht über den Signaturlink, mit oder ohne Kontakt.
  'poa_signing_open(text)',
  'poa_signing_document(text)',
  'poa_signing_request_code(text)',
  'poa_signing_code_status(text, uuid)',
  'poa_signing_submit_code(text, text)',
  'poa_signing_complete(text, text, boolean, inet, text)',
  // GwG-Selbstauskunft: Die Einladung bestimmt der Tokenhash des Kontexts.
  'gwg_guest_open()',
  'gwg_guest_invite(boolean)',
  'gwg_guest_privacy()',
  'gwg_guest_draft()',
  'gwg_guest_draft_save(integer, jsonb)',
  'gwg_guest_identity_source(uuid, boolean)',
  'gwg_guest_upload(text, text, text, text, text, text, bytea, bigint, integer)',
  'gwg_guest_discard(uuid)',
  'gwg_guest_submit(jsonb, inet, text)',
  // Prüfkette, Benachrichtigungen, Ereignisse, Speicherjournal.
  'client_event_recipients(uuid, uuid, client_responsibility_role[])',
  'interaction_notification_recipients(uuid)',
  'upsert_client_contact_notification(uuid, uuid, uuid, notification_kind, text, text, text, text, text)',
  'resolve_client_contact_notifications(uuid, text, uuid)',
  'portal_event_form_submitted(uuid, uuid)',
  'portal_event_request_answered(uuid)',
  'discard_open_form_upload(uuid, text, uuid)',
];
