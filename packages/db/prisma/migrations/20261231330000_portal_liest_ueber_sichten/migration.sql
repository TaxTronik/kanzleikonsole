-- ACCESS-TENANT-RLS-001: Das Portal liest über Sichten im Schema portal.
--
-- Ein Leserecht an der Tabelle genügt, um fremde Zeilen auszufragen: PostgreSQL prüft leckfreie
-- Vergleiche (text, bytea, date, Zahlen) vor der Policy, und EXPLAIN ANALYZE zeigt, ob danach
-- noch eine Bedingung der Policy lief. Die Sichten geben jeden Wert durch app.portal_value. Weil
-- die Funktion nicht als leckfrei gilt, rechnet PostgreSQL sie erst für Zeilen, die die Policy
-- durchgelassen hat. Kennungen (uuid) bleiben unverändert, damit Indizes und Verknüpfungen
-- greifen. Die Policies gelten für taxtronik_app als Eigentümer der Sichten und fragen wie bisher
-- die Sitzung der Verbindung.
BEGIN;

CREATE SCHEMA portal;
GRANT USAGE ON SCHEMA portal TO taxtronik_portal;

-- Nicht LEAKPROOF: Daran hängt der Schutz. plpgsql, weil PostgreSQL eine SQL-Funktion einsetzt.
CREATE FUNCTION app.portal_value(p_value anyelement)
RETURNS anyelement
LANGUAGE plpgsql
IMMUTABLE STRICT PARALLEL SAFE COST 1
AS $function$ BEGIN RETURN p_value; END $function$;

REVOKE ALL ON FUNCTION app.portal_value(anyelement) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_value(anyelement) TO taxtronik_portal;

-- Legt die Sicht einer Tabelle an oder ergänzt Spalten am Ende. pg_restore --no-owner übergibt
-- sie dem Superuser, für den keine Policy gilt; die Sicht bleibt dann leer, bis der Restore sie
-- taxtronik_app zurückgibt.
CREATE FUNCTION app.portal_view(p_table text, p_columns text)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_columns text;
  v_missing text;
BEGIN
  SELECT string_agg(
           CASE WHEN a.atttypid = 'uuid'::regtype THEN format('%I', a.attname)
                ELSE format('app.portal_value(%1$I) AS %1$I', a.attname) END, ', ' ORDER BY s.nr),
         string_agg(s.name, ', ') FILTER (WHERE a.attname IS NULL)
    INTO STRICT v_columns, v_missing
    FROM regexp_split_to_table(btrim(p_columns, E' \n'), '\s+') WITH ORDINALITY AS s(name, nr)
    LEFT JOIN pg_attribute a
      ON a.attrelid = format('public.%I', p_table)::regclass
     AND a.attname = s.name AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Tabelle % hat keine Spalte %.', p_table, v_missing;
  END IF;
  EXECUTE format(
    $view$
      CREATE OR REPLACE VIEW portal.%1$I AS SELECT %2$s FROM public.%1$I
       WHERE has_table_privilege('taxtronik_app', 'portal.%1$I', 'SELECT WITH GRANT OPTION')
    $view$, p_table, v_columns);
  EXECUTE format('ALTER VIEW portal.%I OWNER TO taxtronik_app', p_table);
  EXECUTE format('GRANT SELECT ON portal.%I TO taxtronik_portal', p_table);
END;
$function$;

REVOKE ALL ON FUNCTION app.portal_view(text, text) FROM PUBLIC;

SELECT app.portal_view('client', '
  id tenant_id name allow_active street postal_code city country_iso vat_id invoice_email
  mandate_ended_at anonymized_at
');
SELECT app.portal_view('client_contact', '
  id tenant_id client_id email full_name active notifications_enabled ical_token_version
  accessible_display accessible_display_font_size accessible_display_spacing
  accessible_display_contrast accessible_display_reduce_motion
');
SELECT app.portal_view('client_consent', '
  id client_id notice_version notice_snapshot consents signed_by_contact created_at
');
SELECT app.portal_view('client_handover', '
  id client_id label contents status received_at ready_at picked_up_at
');
SELECT app.portal_view('client_master_change_request', '
  id client_id fields status created_at decision_note
');
SELECT app.portal_view('client_tax_registration', '
  id tenant_id client_id label state_code number_elster tax_office_name tax_office_code
  is_primary archived_at created_at updated_at
');
SELECT app.portal_view('tenant', '
  id name
');
SELECT app.portal_view('audit_log', '
  id tenant_id action resource_type resource_id after
');
SELECT app.portal_view('document', '
  id tenant_id client_id title classification mime_type retention_until created_at deleted_at
  shared_with_client_at gwg_onboarding_invite_id gwg_destruction_requested_at gwg_destroyed_at
  form_submission_id form_field_key requires_payroll_access
');
SELECT app.portal_view('document_version', '
  id document_id version_no storage_bucket storage_key sha256 size_bytes immutable scan_status
  scan_completed_at created_by_id created_at storage_version_id pdf_page_count
  pdf_page_count_checked_at mime_type
');
SELECT app.portal_view('fibu_document_reference', '
  id tenant_id client_id document_id fibu_subject fibu_ablageklasse fibu_bezug_art
  fibu_bezug_id fibu_angenommen_am created_at released_at release_reason von_art
  uebergabe_grund uebergabe_versuche fibu_geprueft_am erledigt_am uebergabe_abgewiesen
  uebergabe_hinweis
');
SELECT app.portal_view('tcms_document_reference', '
  id tenant_id client_id document_id created_by created_at released_at tcms_subject
  tcms_event_id tcms_report_key
');
SELECT app.portal_view('tcms_portal_report', '
  id tenant_id client_id contact_id idempotency_key payload_enc sent_at lease_until attempts
  last_attempt_at created_at
');
SELECT app.portal_view('appointment', '
  id owner_staff_id client_id kind status title location starts_at ends_at
');
SELECT app.portal_view('appointment_request', '
  id client_id preferred_staff_id subject proposed_slots status accepted_slot
  accepted_appointment_id rejection_reason created_at
');
SELECT app.portal_view('request', '
  id tenant_id client_id title description priority status due_at created_by_staff created_at
  form_submission_id linked_gwg_id_document_id tax_deadline_id
');
SELECT app.portal_view('request_response', '
  id request_id author_type author_id message document_id created_at
');
SELECT app.portal_view('client_interaction', '
  id client_id contact_id kind source_id revision request_id snapshot status response message
  expires_at created_at
');
SELECT app.portal_view('form_submission', '
  id tenant_id client_id request_id status name answers submitted_at created_by_staff
  created_at schema_snapshot answer_progress_at answer_progress_filled answer_progress_total
  answer_progress_required_filled answer_progress_required_total
');
SELECT app.portal_view('form_submission_revision', '
  id submission_id sequence schema_snapshot answers submitted_at
');
SELECT app.portal_view('form_submission_revision_file', '
  id revision_id field_key document_version_id sha256
');
SELECT app.portal_view('invoice', '
  id client_id number issue_date due_date status subject total_amount sent_at document_id
  storno_of_id
');
SELECT app.portal_view('tax_filing', '
  id client_id kind period filing_date expected_assessed expected_prepaid expected_refund
  expected_pay client_note document_id shared_with_client shared_at
');
SELECT app.portal_view('tax_notice', '
  id notice_date appeal_deadline status assessed_amount refund_amount pay_amount document_id
  updated_at filing_id date_basis deadline_calculation_status manual_review_required
');
SELECT app.portal_view('bwa_period', '
  id client_id period_type period_key from_date to_date source
');
SELECT app.portal_view('bwa_position', '
  id period_id number amount
');
SELECT app.portal_view('bwa_plan', '
  id tenant_id client_id name year base_period_id notes status created_by created_by_type
  created_at updated_at updated_by updated_by_type
');
SELECT app.portal_view('bwa_plan_line', '
  id plan_id axis amount note
');
SELECT app.portal_view('client_assistance_case', '
  id tenant_id client_id kind title schema_snapshot answers revision status
  source_document_version_id source_hash confirmed_at submitted_by_contact reviewed_by_staff
  review_note created_at updated_at external_document_version_id external_document_hash
');
SELECT app.portal_view('client_assistance_revision', '
  id case_id revision answers status actor_id actor_type occurred_at snapshot snapshot_hash
  source_version_id external_version_id
');
SELECT app.portal_view('client_assistance_output', '
  id revision_id format generator_version snapshot_hash manifest document_version_id
  output_hash status created_by actor_type created_at completed_at
');
SELECT app.portal_view('payroll_intake', '
  id tenant_id client_id employee_label schema_snapshot employer_answers revision status
  expires_at revoked_at employer_confirmed_at employee_submitted_at reviewed_at
  reviewed_by_staff review_note advisor_number client_number personnel_number
  numbers_confirmed_at created_by_staff created_at
');
SELECT app.portal_view('payroll_attachment', '
  id tenant_id intake_id audience uploaded_by revision filename mime_type status
  storage_bucket storage_key storage_version_id sha256 size_bytes created_at
');
SELECT app.portal_view('portal_inbox_thread', '
  id tenant_id client_id subject topic status attention created_by_contact_id
  assigned_staff_id last_message_at resolved_at
');
SELECT app.portal_view('portal_inbox_message', '
  id tenant_id client_id thread_id author_type author_id body client_mutation_id created_at
');
SELECT app.portal_view('portal_inbox_read', '
  tenant_id client_id thread_id contact_id last_read_at
');
SELECT app.portal_view('portal_inbox_upload_batch', '
  id tenant_id client_id created_by_contact_id purpose target_thread_id status expires_at
  created_at
');
SELECT app.portal_view('portal_inbox_attachment', '
  id tenant_id client_id batch_id message_id original_name mime_type storage_bucket
  storage_key storage_version_id sha256 size_bytes scan_status decision accepted_document_id
  rejection_reason position
');

COMMIT;
