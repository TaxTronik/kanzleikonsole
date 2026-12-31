-- ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001: Rechte der Rolle taxtronik_portal.
--
-- Spalten statt ganzer Tabellen, wo eine Zeile Vermerke, Kennungen oder Hashes der Kanzlei
-- enthält. Die Rolle hat keine Default-Privilegien: Neue Tabellen, Spalten und Funktionen
-- bleiben zu. Soll-Liste: packages/db/src/testing/portalrechte.ts.
BEGIN;

GRANT SELECT (id, tenant_id) ON public.client TO taxtronik_portal;
GRANT SELECT (id, tenant_id, client_id) ON public.client_contact TO taxtronik_portal;
GRANT UPDATE (
  updated_at, notifications_enabled, accessible_display, accessible_display_font_size,
  accessible_display_spacing, accessible_display_contrast, accessible_display_reduce_motion
) ON public.client_contact TO taxtronik_portal;
GRANT SELECT (id) ON public.client_consent TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, notice_version, notice_snapshot, consents, source, signed_by_name,
  signed_by_contact, is_revocation, note, created_at
) ON public.client_consent TO taxtronik_portal;
GRANT SELECT (id) ON public.client_master_change_request TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, contact_id, fields, note, status, created_at
) ON public.client_master_change_request TO taxtronik_portal;
GRANT SELECT (
  id, tenant_id, classification, form_submission_id, origin
) ON public.document TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, title, classification, mime_type, created_at, updated_at,
  shared_with_client_at, form_submission_id, form_field_key, requires_payroll_access,
  has_mandate_artifact, origin, vertraulich
) ON public.document TO taxtronik_portal;
GRANT UPDATE (
  title, updated_at
) ON public.document TO taxtronik_portal;
GRANT SELECT (id) ON public.document_version TO taxtronik_portal;
GRANT INSERT (
  document_id, version_no, storage_bucket, storage_key, sha256, size_bytes, immutable,
  scan_status, created_by_id, created_at, pdf_page_count, mime_type
) ON public.document_version TO taxtronik_portal;
GRANT SELECT (id) ON public.fibu_document_reference TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, document_id, document_version_id, sha256, fibu_subject,
  fibu_beleg_zweck, created_by, created_at, von_art, von_id, uebergabe_versuche
) ON public.fibu_document_reference TO taxtronik_portal;
GRANT SELECT (
  id, tenant_id, client_id, created_by, tcms_report_key, released_at, tcms_subject,
  tcms_execution_id, tcms_evidence_id, tcms_event_id
) ON public.tcms_document_reference TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, document_id, document_version_id, sha256, tcms_execution_id,
  created_by, created_at, tcms_subject, tcms_report_key
) ON public.tcms_document_reference TO taxtronik_portal;
GRANT UPDATE (
  tcms_evidence_id, released_at, released_by, release_reason, tcms_event_id
) ON public.tcms_document_reference TO taxtronik_portal;
GRANT SELECT (
  id, tenant_id, client_id, contact_id, lease_token, lease_until, attempts, sent_at
) ON public.tcms_portal_report TO taxtronik_portal;
GRANT INSERT (
  id, tenant_id, client_id, contact_id, idempotency_key, lease_until, attempts, created_at,
  lease_token
) ON public.tcms_portal_report TO taxtronik_portal;
GRANT UPDATE (
  payload_enc, sent_at, lease_until, attempts, last_attempt_at, lease_token
) ON public.tcms_portal_report TO taxtronik_portal;
GRANT SELECT (id, client_id, status) ON public.appointment_request TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, created_by_contact, preferred_staff_id, subject, notes,
  proposed_slots, status, created_at, updated_at
) ON public.appointment_request TO taxtronik_portal;
GRANT UPDATE (
  status, decided_at, updated_at
) ON public.appointment_request TO taxtronik_portal;
GRANT SELECT (id, tenant_id, client_id, status) ON public.request TO taxtronik_portal;
GRANT UPDATE (
  status, updated_at
) ON public.request TO taxtronik_portal;
GRANT SELECT (id) ON public.request_response TO taxtronik_portal;
GRANT INSERT (
  request_id, author_type, author_id, message, document_id, created_at
) ON public.request_response TO taxtronik_portal;
GRANT SELECT (id, contact_id, status, expires_at) ON public.client_interaction TO taxtronik_portal;
GRANT UPDATE (
  status, response, message, responded_at
) ON public.client_interaction TO taxtronik_portal;
GRANT SELECT (id, client_id, status) ON public.form_submission TO taxtronik_portal;
GRANT UPDATE (
  status, answers, submitted_by_contact, submitted_at, updated_at, answer_progress_at,
  answer_progress_filled, answer_progress_total, answer_progress_required_filled,
  answer_progress_required_total
) ON public.form_submission TO taxtronik_portal;
GRANT SELECT (id) ON public.bwa_period TO taxtronik_portal;
GRANT SELECT (id, created_by_type) ON public.bwa_plan TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, name, year, base_period_id, notes, status, created_by,
  created_by_type, created_at, updated_at, updated_by, updated_by_type
) ON public.bwa_plan TO taxtronik_portal;
GRANT UPDATE (
  name, notes, status, updated_at, updated_by, updated_by_type
) ON public.bwa_plan TO taxtronik_portal;
GRANT SELECT (plan_id) ON public.bwa_plan_line TO taxtronik_portal;
GRANT INSERT (
  plan_id, axis, amount, note
) ON public.bwa_plan_line TO taxtronik_portal;
GRANT SELECT (id, tenant_id, client_id) ON public.client_assistance_case TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, kind, title, schema_snapshot, answers, revision, status,
  source_document_version_id, source_hash, confirmed_at, submitted_by_contact,
  reviewed_by_staff, review_note, created_at, updated_at
) ON public.client_assistance_case TO taxtronik_portal;
GRANT UPDATE (
  answers, revision, status, source_document_version_id, source_hash, confirmed_at,
  submitted_by_contact, reviewed_by_staff, review_note, updated_at,
  external_document_version_id, external_document_hash
) ON public.client_assistance_case TO taxtronik_portal;
GRANT SELECT (id) ON public.client_assistance_revision TO taxtronik_portal;
GRANT INSERT (
  case_id, revision, answers, status, actor_id, actor_type, occurred_at, snapshot,
  snapshot_hash, source_version_id, external_version_id
) ON public.client_assistance_revision TO taxtronik_portal;
GRANT SELECT (id) ON public.client_assistance_output TO taxtronik_portal;
GRANT INSERT (
  revision_id, format, generator_version, snapshot_hash, manifest, status, created_by,
  actor_type, created_at
) ON public.client_assistance_output TO taxtronik_portal;
GRANT UPDATE (
  document_version_id, output_hash, status
) ON public.client_assistance_output TO taxtronik_portal;
GRANT SELECT (id) ON public.payroll_intake TO taxtronik_portal;
GRANT UPDATE (
  employer_answers, revision, status, employer_confirmed_at
) ON public.payroll_intake TO taxtronik_portal;
GRANT SELECT (id, intake_id, revoked_at) ON public.payroll_employee_invite TO taxtronik_portal;
GRANT INSERT (
  tenant_id, intake_id, token_hash, expires_at, created_at
) ON public.payroll_employee_invite TO taxtronik_portal;
GRANT UPDATE (
  revoked_at
) ON public.payroll_employee_invite TO taxtronik_portal;
GRANT SELECT (id) ON public.payroll_attachment TO taxtronik_portal;
GRANT INSERT (
  tenant_id, intake_id, audience, uploaded_by, revision, filename, mime_type, status,
  storage_bucket, storage_key, sha256, size_bytes, created_at
) ON public.payroll_attachment TO taxtronik_portal;
GRANT SELECT (id, assigned_staff_id) ON public.portal_inbox_thread TO taxtronik_portal;
GRANT INSERT (
  id, tenant_id, client_id, subject, topic, status, attention, created_by_contact_id,
  last_message_at, created_at, updated_at
) ON public.portal_inbox_thread TO taxtronik_portal;
GRANT SELECT (id) ON public.portal_inbox_message TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, thread_id, author_type, author_id, body, client_mutation_id,
  created_at
) ON public.portal_inbox_message TO taxtronik_portal;
GRANT SELECT (thread_id, contact_id, last_read_at) ON public.portal_inbox_read TO taxtronik_portal;
GRANT INSERT ON public.portal_inbox_read TO taxtronik_portal;
GRANT UPDATE (
  last_read_at
) ON public.portal_inbox_read TO taxtronik_portal;
GRANT SELECT (
  id, tenant_id, client_id, created_by_contact_id
) ON public.portal_inbox_upload_batch TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, created_by_contact_id, purpose, target_thread_id, status, created_at,
  updated_at
) ON public.portal_inbox_upload_batch TO taxtronik_portal;
GRANT UPDATE (
  status, manifest_sha256, consumed_at, discarded_at, updated_at
) ON public.portal_inbox_upload_batch TO taxtronik_portal;
GRANT SELECT (id, message_id) ON public.portal_inbox_attachment TO taxtronik_portal;
GRANT INSERT (
  tenant_id, client_id, batch_id, original_name, mime_type, storage_bucket, storage_key,
  sha256, size_bytes, scan_status, decision, position, created_at, updated_at
) ON public.portal_inbox_attachment TO taxtronik_portal;
GRANT UPDATE (
  message_id, updated_at
) ON public.portal_inbox_attachment TO taxtronik_portal;

GRANT EXECUTE ON FUNCTION
  app.client_event_recipients(uuid, uuid, client_responsibility_role[]),
  app.client_scope(),
  app.client_scope_list(),
  app.confidential_document_access(uuid),
  app.contact_full_name(),
  app.contact_thread_last_message_at(uuid),
  app.contact_submitted_attachment_ids(),
  app.contact_inbox_client_id(),
  app.contact_open_batch_ids(),
  app.contact_open_client_id(),
  app.contact_payroll_intake_ids(),
  app.current_actor_id(),
  app.current_actor_type(),
  app.current_tenant_id(),
  app.discard_open_form_upload(uuid, text, uuid),
  app.festschreibung_abweichungen(jsonb, jsonb, text[], text[]),
  app.gwg_beleg_sperre(uuid, uuid),
  app.gwg_beleg_zuordnung(uuid, uuid, uuid),
  app.visible_risk_analysis_ids(),
  app.interaction_notification_recipients(uuid),
  app.interaction_request(uuid),
  app.lock_own_client(uuid, uuid),
  app.lock_referenced_client(uuid, uuid, text),
  app.login_page_settings(text),
  app.kontakt_speicherort_frei(text, text),
  app.mandate_artifact_document_allowed(uuid, text),
  app.notify_portal_inbox_activity(uuid, uuid, uuid),
  app.own_client_id_set(),
  app.own_client_ids(),
  app.payroll_capture_authorized_revision(uuid),
  app.payroll_employee_part_started(uuid),
  app.payroll_guest_attachment(text, uuid),
  app.payroll_guest_exchange(text, text),
  app.payroll_guest_logout(text),
  app.payroll_guest_read(text),
  app.payroll_guest_save(text, integer, jsonb, boolean),
  app.payroll_guest_upload_intent(text, jsonb),
  app.portal_bwa_plan_delete(uuid, boolean),
  app.portal_document_is_poa(uuid),
  app.portal_inbox_attachment_receipts(uuid, uuid),
  app.portal_inbox_contact_search_candidates(text, text, text, text, integer),
  app.portal_inbox_lock_contact_thread(uuid, uuid, uuid),
  app.portal_inbox_recipients(uuid),
  app.portal_lock_client(),
  app.portal_lock_document(uuid),
  app.portal_lock_notice(uuid),
  app.portal_profiles(),
  app.portal_responsible_staff(),
  app.portal_settings(text[]),
  app.portal_staff_names(uuid[]),
  app.portal_staff_options(),
  app.portal_tcms_report_delete(uuid),
  app.read_schema(),
  app.resolve_client_contact_notifications(uuid, text, uuid),
  app.retention_until_from_utc(timestamp without time zone, integer),
  app.staff_has_permission(text),
  app.upsert_client_contact_notification(uuid, uuid, uuid, notification_kind, text, text, text, text, text),
  app.verweis_sichtbar(text, uuid)
TO taxtronik_portal;

COMMIT;
