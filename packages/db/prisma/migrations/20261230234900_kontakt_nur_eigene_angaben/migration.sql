-- Kontakte schreiben nur, was ihr Vorgang im Portal schreibt
-- ACCESS-TENANT-RLS-001, DOC-VERSION-IMMUTABILITY-001, DOC-UPLOAD-JOURNAL-001,
-- DOC-PORTAL-SHARING-001, FORM-SCHEMA-SNAPSHOT-001, REQ-LIFECYCLE-001,
-- TCMS-NACHWEIS-001, FIBU-NACHWEIS-001
--
-- Die Mandantengrenze lässt einen Kontakt nur an Zeilen seines Mandanten. Welche Spalten er dort
-- ändert, in welchem Stand und mit welchen Angaben er anlegt, prüfte bisher allein die Anwendung.
--
-- Vorgabe des Releases: Die Dateien laufen mit psql ohne umschließende Transaktion.
BEGIN;

-- ---------------------------------------------------------------------------
-- Spalten: Die Argumente des Triggers nennen, was ein Portalweg an der Zeile ändert.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.guard_kontakt_spalten() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  verboten TEXT[];
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT' OR NOT row_security_active(TG_RELID) THEN
    RETURN NEW;
  END IF;
  verboten := app.festschreibung_abweichungen(
    to_jsonb(OLD), to_jsonb(NEW), TG_ARGV::text[] || 'updated_at'::text);
  IF verboten <> '{}' THEN
    RAISE EXCEPTION 'Ein Kontakt ändert in % nicht: %', TG_TABLE_NAME, array_to_string(verboten, ', ')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app.guard_kontakt_spalten() FROM PUBLIC;

CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.appointment_request
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('status', 'decided_at');
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.bwa_plan
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten(
    'name', 'notes', 'status', 'updated_by', 'updated_by_type');
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.client_assistance_case
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten(
    'answers', 'revision', 'status', 'confirmed_at', 'submitted_by_contact',
    'source_document_version_id', 'source_hash', 'review_note', 'reviewed_by_staff',
    'external_document_version_id', 'external_document_hash');
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.client_interaction
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten(
    'status', 'response', 'message', 'responded_at');
-- Formularbeleg: neuer Dateiname.
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.document
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('title');
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.form_submission
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten(
    'answers', 'status', 'submitted_at', 'submitted_by_contact', 'answer_progress_at',
    'answer_progress_filled', 'answer_progress_total', 'answer_progress_required_filled',
    'answer_progress_required_total');
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.payroll_employee_invite
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('revoked_at');
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.payroll_intake
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten(
    'revision', 'employer_answers', 'employer_confirmed_at', 'status');
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.request
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('status');
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.tcms_document_reference
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten(
    'tcms_evidence_id', 'tcms_event_id', 'released_at', 'released_by', 'release_reason');
CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.tcms_portal_report
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten(
    'payload_enc', 'sent_at', 'lease_token', 'lease_until', 'attempts', 'last_attempt_at');

-- ---------------------------------------------------------------------------
-- Zeitpunkte und Urheber: Eine Zeile hält fest, was der Kontakt gerade selbst tut. Das erste
-- Argument nennt die Zeitpunkte, das zweite die Spalten mit seiner Kennung; updated_at gehört
-- überall dazu. Leeren kann er eine Angabe nicht. Ausnahme: Überarbeitet er einen zur Korrektur
-- zurückgegebenen Vorgang, entfällt seine Bestätigung. Die Zeit setzt die Anwendung, weil sie auch
-- in Nachweise eingeht; der Spielraum gilt der Uhr.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.guard_kontakt_angaben() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  alt JSONB;
  neu JSONB;
  spalte TEXT;
  angabe TEXT;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT' OR NOT row_security_active(TG_RELID) THEN
    RETURN NEW;
  END IF;
  alt := to_jsonb(OLD);
  neu := to_jsonb(NEW);
  FOREACH spalte IN ARRAY TG_ARGV[0]::text[] || 'updated_at'::text LOOP
    angabe := neu ->> spalte;
    CONTINUE WHEN angabe IS NOT DISTINCT FROM alt ->> spalte
      OR (angabe IS NULL AND spalte = 'confirmed_at' AND alt ->> 'status' = 'RETURNED');
    -- Spalten ohne Zeitzone enthalten UTC.
    IF ((angabe || CASE WHEN angabe ~ '[+-][0-9:]+$' THEN '' ELSE 'Z' END)::timestamptz
        BETWEEN clock_timestamp() - interval '5 minutes'
            AND clock_timestamp() + interval '5 minutes') IS NOT TRUE THEN
      RAISE EXCEPTION 'Ein Kontakt setzt %.% nur auf die aktuelle Zeit.', TG_TABLE_NAME, spalte
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  FOREACH spalte IN ARRAY coalesce(TG_ARGV[1], '{}')::text[] LOOP
    angabe := neu ->> spalte;
    CONTINUE WHEN angabe IS NOT DISTINCT FROM alt ->> spalte;
    IF angabe IS DISTINCT FROM app.current_actor_id()::text THEN
      RAISE EXCEPTION 'Ein Kontakt nennt in %.% nur sich selbst.', TG_TABLE_NAME, spalte
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app.guard_kontakt_angaben() FROM PUBLIC;

CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.appointment_request
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,decided_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.bwa_plan
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.client_assistance_case
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,confirmed_at}', '{submitted_by_contact}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.client_assistance_output
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,completed_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.client_assistance_revision
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{occurred_at}');
-- DSGVO-CONSENT-SNAPSHOT-001: Bei Einwilligungen gilt der jüngste Eintrag. Sein Zeitpunkt kommt von
-- der Datenbank, gleich wer einträgt; sonst überdauerte eine vordatierte Erklärung den Widerruf.
CREATE FUNCTION app.set_client_consent_time() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  NEW.created_at := clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app.set_client_consent_time() FROM PUBLIC;
CREATE TRIGGER _eintragszeit BEFORE INSERT ON public.client_consent
  FOR EACH ROW WHEN (SESSION_USER IN ('taxtronik_app', 'taxtronik_portal'))
  EXECUTE FUNCTION app.set_client_consent_time();
CREATE TRIGGER _kontakt_angaben BEFORE UPDATE ON public.client_contact
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.client_master_change_request
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.document
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,shared_with_client_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.document_version
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,pdf_page_count_checked_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.fibu_document_reference
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.form_submission
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{submitted_at,answer_progress_at}', '{submitted_by_contact}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.payroll_attachment
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.payroll_employee_invite
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,redeemed_at,revoked_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.payroll_intake
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{employer_confirmed_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.portal_inbox_attachment
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.portal_inbox_message
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.portal_inbox_thread
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,last_message_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.portal_inbox_upload_batch
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,consumed_at,discarded_at}');
CREATE TRIGGER _kontakt_angaben BEFORE UPDATE ON public.request
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.request_response
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.tcms_document_reference
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,released_at}', '{released_by}');
CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.tcms_portal_report
  FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,sent_at,last_attempt_at}');

-- ---------------------------------------------------------------------------
-- Speicherort: Ein Kontakt nennt nur einen neuen Schlüssel seiner Kanzlei, in genau der Form, die
-- die Ablage vergibt, und dazu den Bucket dieser Schutzstufe. Sonst läse die Kanzlei über seine
-- Zeile eine fremde Datei oder ließe sie löschen. Eine andere Schreibweise desselben Schlüssels
-- (doppelter Schrägstrich) passt nicht zur Form. Die Funktion antwortet nur Kontakten und nennt
-- keine Zeile.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.kontakt_speicherort_frei(p_bucket text, p_key text) RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $$
  SELECT coalesce(
    app.current_actor_type() = 'CLIENT_CONTACT'
    AND p_key ~ ('^tenants/' || app.current_tenant_id()::text || '/'
          || CASE p_bucket WHEN 'general' THEN 'none' WHEN 'gobd' THEN 'gobd' END
          || '/\d{4}/\d{2}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.bin$')
    AND NOT EXISTS (SELECT 1 FROM public.document_version t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.storage_orphan t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.payroll_attachment t WHERE t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.portal_inbox_attachment t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.dsgvo_export t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.audit_archive t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.risk_analysis t
                     WHERE (t.raw_result_bucket = p_bucket AND t.raw_result_key = p_key)
                        OR (t.archive_bucket = p_bucket AND t.archive_key = p_key)),
    FALSE)
$$;
REVOKE ALL ON FUNCTION app.kontakt_speicherort_frei(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kontakt_speicherort_frei(text, text)
  TO taxtronik_app, taxtronik_owner;

ALTER POLICY payroll_attachment_employer_insert ON public.payroll_attachment
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND intake_id = ANY ((SELECT app.contact_payroll_intake_ids())::uuid[])
    AND audience = 'EMPLOYER'
    AND uploaded_by = (SELECT app.current_actor_id())
    AND status = 'PENDING'
    AND storage_version_id IS NULL
    AND app.kontakt_speicherort_frei('general', storage_key)
    AND storage_bucket = 'general'
  );

ALTER POLICY portal_inbox_attachment_contact_insert ON public.portal_inbox_attachment
  WITH CHECK (
    batch_id = ANY ((SELECT app.contact_open_batch_ids())::uuid[])
    AND client_id = (SELECT app.contact_inbox_client_id())
    AND app.kontakt_speicherort_frei('general', storage_key)
    AND storage_bucket = 'general'
  );

-- ---------------------------------------------------------------------------
-- Dokumente: eigene Uploads. Ein Formularbeleg gehört dem Kontakt, solange das Formular offen ist.
-- Das Ende der Aufbewahrung wählt er nie: Der Worker trägt es ein, sobald die geprüfte Datei an
-- ihrem Ziel liegt.
-- ---------------------------------------------------------------------------
ALTER POLICY document_contact_insert ON public.document
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND NOT requires_payroll_access
    AND shared_with_client_at IS NOT NULL
    AND retention_until IS NULL
    AND CASE origin
      WHEN 'PORTAL_UPLOAD' THEN classification = 'GENERAL'
        OR (classification = 'GOBD_INVOICE' AND form_submission_id IS NULL)
      WHEN 'PORTAL_ASSISTANCE' THEN form_submission_id IS NULL
        AND classification IN ('GOBD_TAX', 'GOBD_INVOICE')
      ELSE false END
    AND (form_submission_id IS NULL
      OR EXISTS (SELECT 1 FROM public.form_submission formular
                  WHERE formular.id = document.form_submission_id
                    AND formular.status IN ('PENDING', 'DRAFT')))
    AND num_nonnulls(
      owner_staff_id, shared_by_staff, acknowledged_at, acknowledged_by_staff,
      deleted_at, deleted_by_staff, delete_reason, workflow_item_id, analysis_id, reminder_id,
      folder_id, gwg_onboarding_invite_id, gwg_destruction_requested_at,
      gwg_destruction_requested_by, gwg_destruction_error, gwg_destroyed_at) = 0
    AND NOT has_mandate_artifact
  );

ALTER POLICY document_contact_update ON public.document
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND NOT requires_payroll_access
    AND EXISTS (SELECT 1 FROM public.form_submission formular
                 WHERE formular.id = document.form_submission_id
                   AND formular.status IN ('PENDING', 'DRAFT'))
  );

-- Die erste Fassung eines eigenen Uploads; eine weitere nur am Beleg eines offenen Formulars.
-- Immer ungeprüft: Ergebnis der Virenprüfung, Fassung im Speicher und Sperre trägt der Worker ein.
ALTER POLICY document_version_contact_insert ON public.document_version
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND created_by_id = (SELECT app.current_actor_id())
    AND scan_status = 'PENDING'
    AND num_nonnulls(scan_completed_at, storage_version_id) = 0
    AND NOT immutable
    AND app.kontakt_speicherort_frei(storage_bucket, storage_key)
    AND EXISTS (
      SELECT 1 FROM public.document parent
       WHERE parent.id = document_version.document_id
         AND document_version.storage_bucket
           = CASE WHEN parent.classification = 'GENERAL' THEN 'general' ELSE 'gobd' END
         AND ((document_version.version_no = 1
             AND parent.origin IN ('PORTAL_UPLOAD', 'PORTAL_ASSISTANCE'))
           OR EXISTS (SELECT 1 FROM public.form_submission formular
                       WHERE formular.id = parent.form_submission_id
                         AND formular.status IN ('PENDING', 'DRAFT'))))
  );

-- ---------------------------------------------------------------------------
-- Formulare und Anforderungen: Der Kontakt arbeitet am offenen Vorgang und gibt ihn ab.
-- ---------------------------------------------------------------------------
ALTER POLICY form_submission_contact_update ON public.form_submission
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND status IN ('PENDING', 'DRAFT')
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND (status IN ('PENDING', 'DRAFT')
      OR (status = 'SUBMITTED' AND submitted_by_contact = (SELECT app.current_actor_id())))
  );

ALTER POLICY request_contact_update ON public.request
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND status IN ('OPEN', 'IN_PROGRESS')
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND status = 'RESPONDED'
  );

-- ---------------------------------------------------------------------------
-- Bescheide: Das Portal zeigt sie an einer freigegebenen Erklärung oder zu einer Rückfrage.
-- ---------------------------------------------------------------------------
ALTER POLICY tax_notice_contact_select ON public.tax_notice
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND (EXISTS (SELECT 1 FROM public.tax_filing erklaerung
                  WHERE erklaerung.id = tax_notice.filing_id AND erklaerung.shared_with_client)
      OR EXISTS (SELECT 1 FROM public.client_interaction rueckfrage
                  WHERE rueckfrage.kind = 'NOTICE' AND rueckfrage.source_id = tax_notice.id))
  );

-- ---------------------------------------------------------------------------
-- Lesestand: höchstens bis zur letzten Nachricht des Verlaufs.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.contact_thread_last_message_at(p_thread_id uuid) RETURNS timestamptz
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $$
  SELECT verlauf.last_message_at FROM public.portal_inbox_thread verlauf
   WHERE verlauf.id = p_thread_id
     AND verlauf.tenant_id = app.current_tenant_id()
     AND verlauf.client_id = app.contact_inbox_client_id()
$$;
REVOKE ALL ON FUNCTION app.contact_thread_last_message_at(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.contact_thread_last_message_at(uuid) TO taxtronik_app, taxtronik_owner;

ALTER POLICY portal_inbox_read_contact_insert ON public.portal_inbox_read
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_inbox_client_id())
    AND contact_id = (SELECT app.current_actor_id())
    AND last_read_at <= app.contact_thread_last_message_at(thread_id)
  );

ALTER POLICY portal_inbox_read_contact_update ON public.portal_inbox_read
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_inbox_client_id())
    AND contact_id = (SELECT app.current_actor_id())
    AND last_read_at <= app.contact_thread_last_message_at(thread_id)
  );

-- ---------------------------------------------------------------------------
-- Angaben der Kanzlei fehlen in Zeilen, die ein Kontakt anlegt.
-- ---------------------------------------------------------------------------
ALTER POLICY appointment_request_contact_insert ON public.appointment_request
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by_contact = (SELECT app.current_actor_id())
    AND status = 'PENDING'
    AND num_nonnulls(accepted_slot, accepted_appointment_id, rejection_reason, decided_by_staff,
      decided_at) = 0
  );

ALTER POLICY client_assistance_case_contact_insert ON public.client_assistance_case
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND num_nonnulls(reviewed_by_staff, review_note) = 0
  );

-- Der Name, mit dem ein Kontakt bestätigt. Als Eigentümer, weil taxtronik_portal die Namen der
-- Tabelle nicht liest.
CREATE OR REPLACE FUNCTION app.contact_full_name()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT kontakt.full_name FROM public.client_contact kontakt
   WHERE kontakt.id = app.current_actor_id()
     AND kontakt.tenant_id = app.current_tenant_id()
     AND app.current_actor_type() = 'CLIENT_CONTACT';
$function$;

REVOKE ALL ON FUNCTION app.contact_full_name() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.contact_full_name() TO taxtronik_app, taxtronik_owner;

ALTER POLICY client_consent_contact_insert ON public.client_consent
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND signed_by_contact = (SELECT app.current_actor_id())
    AND signed_by_name = (SELECT app.contact_full_name())
    AND source = 'PORTAL'
    AND created_by IS NULL
  );

ALTER POLICY client_master_change_request_contact_insert ON public.client_master_change_request
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND contact_id = (SELECT app.current_actor_id())
    AND status = 'PENDING'
    AND num_nonnulls(decided_at, decided_by, decision_note) = 0
  );

ALTER POLICY fibu_document_reference_contact_insert ON public.fibu_document_reference
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by = (SELECT app.current_actor_id())
    AND von_art = 'MANDANT'
    AND von_id = (SELECT app.current_actor_id())
    AND num_nonnulls(uebergabe_versucht_am, uebergabe_angefordert_am, fibu_geprueft_am,
      erledigt_am, erledigt_von) = 0
  );

-- Eine Verknüpfung entsteht offen. Freigeben kann der Kontakt auch einen Nachweis der Kanzlei: Das
-- Tax-CMS lässt ihn an seiner Kontrollaufgabe jeden Nachweis vor der Einreichung entfernen. Ob das
-- so bleiben soll, ist eine offene Frage an die Kanzlei (TCMS-NACHWEIS-001).
ALTER POLICY tcms_document_reference_contact_insert ON public.tcms_document_reference
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND created_by = (SELECT app.current_actor_id())
    AND num_nonnulls(tcms_evidence_id, tcms_event_id, released_at, released_by, release_reason) = 0
  );

ALTER POLICY tcms_document_reference_contact_update ON public.tcms_document_reference
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND released_at IS NULL
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND client_id = (SELECT app.contact_open_client_id())
    AND (released_at IS NULL OR released_by = (SELECT app.current_actor_id()))
  );

COMMIT;
