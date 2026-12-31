-- DOC-UPLOAD-JOURNAL-001, ACCESS-TENANT-RLS-001, PORTAL-INBOX-SUBMISSION-001,
-- PAYROLL-INTAKE-001: Das Ergebnis der Virenprüfung trägt nur noch der Worker ein.
--
-- Ein Upload aus dem Portal steht mit Zielort, Größe und Prüfsumme als PENDING in seiner Tabelle,
-- die Datei im Eingang des Objektspeichers. Der Worker (upload-abschluss) prüft sie erneut, legt
-- sie mit Frist an ihr Ziel und trägt CLEAN oder INFECTED ein. Die Zeile nennt den Zielort,
-- bevor dort etwas liegt: Sie ist selbst die Speicherabsicht. Mandant und Gast schließen keine
-- Absicht mehr ab und setzen kein Prüfergebnis.
BEGIN;

-- ---------------------------------------------------------------------------
-- Speicherjournal: nur noch Kanzlei und System
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.settle_storage_intent(p_intent_id uuid, p_storage_bucket text, p_storage_key text, p_storage_version_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
  v_version_id TEXT := COALESCE(p_storage_version_id, '');
  v_settled INTEGER;
BEGIN
  IF v_tenant_id IS NULL
     OR app.current_actor_type() IS NULL
     OR app.current_actor_type() NOT IN ('STAFF', 'SYSTEM') THEN
    RAISE EXCEPTION 'STORAGE_INTENT_CONTEXT: Speicherabsicht nur für Kanzlei und System abschließbar.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Abschluss nur mit dauerhafter Referenz derselben Transaktion bzw. desselben
  -- Tenants: Eine als REFERENCED geschlossene Absicht wird nie mehr geloescht.
  -- Referenzen sind Dokumentversionen (mit Objektversion) und die Rohergebnis-
  -- bzw. Archivverweise einer Risikoanalyse (Schluessel je Versuch eindeutig).
  IF NOT EXISTS (
    SELECT 1
      FROM public.document_version version
      JOIN public.document document ON document.id = version.document_id
     WHERE version.storage_bucket = p_storage_bucket
       AND version.storage_key = p_storage_key
       AND version.storage_version_id IS NOT DISTINCT FROM NULLIF(v_version_id, '')
       AND document.tenant_id = v_tenant_id
  ) AND NOT EXISTS (
    SELECT 1
      FROM public.risk_analysis analysis
     WHERE analysis.tenant_id = v_tenant_id
       AND (
         (analysis.raw_result_bucket = p_storage_bucket AND analysis.raw_result_key = p_storage_key)
         OR (analysis.archive_bucket = p_storage_bucket AND analysis.archive_key = p_storage_key)
       )
  ) THEN
    RAISE EXCEPTION 'STORAGE_INTENT_UNREFERENCED: Speicherabsicht ohne Dokumentversion oder Risikoanalyse.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  UPDATE public.storage_orphan journal
     SET storage_version_id = v_version_id,
         resolution = 'REFERENCED',
         cleaned_at = now(),
         cleanup_error = NULL,
         updated_at = now()
   WHERE journal.id = p_intent_id
     AND journal.tenant_id = v_tenant_id
     AND journal.intent
     AND journal.cleaned_at IS NULL
     AND journal.cleanup_claimed_at IS NULL
     AND journal.storage_bucket = p_storage_bucket
     AND journal.storage_key = p_storage_key
     AND journal.storage_version_id IN ('', v_version_id);
  GET DIAGNOSTICS v_settled = ROW_COUNT;
  IF v_settled <> 1 THEN
    RAISE EXCEPTION 'STORAGE_INTENT_NOT_OPEN: Speicherabsicht ist nicht mehr offen.'
      USING ERRCODE = 'restrict_violation';
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Posteingang: Der Kontakt bindet seinen Anhang nur an eine Nachricht. Absenden darf er eine noch
-- ungeprüfte Datei, eine abgewiesene nicht.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.portal_inbox_attachment_guard_v2()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  batch_row public.portal_inbox_upload_batch;
  message_row public.portal_inbox_message;
  attachment_count INTEGER;
  attachment_size BIGINT;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.client client
    WHERE client.id = NEW.client_id
      AND client.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Portal-Inbox-Mandant gehört nicht zum Tenant-Scope'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  SELECT * INTO batch_row
    FROM public.portal_inbox_upload_batch batch
   WHERE batch.id = NEW.batch_id
     AND batch.tenant_id = NEW.tenant_id
     AND batch.client_id = NEW.client_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Anhang benötigt einen Batch desselben Scope';
  END IF;
  IF NEW.storage_key NOT LIKE 'tenants/' || NEW.tenant_id::TEXT || '/%' THEN
    RAISE EXCEPTION 'Staging-Key liegt nicht im Tenant-Präfix';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF batch_row.status <> 'OPEN' OR batch_row.expires_at <= CURRENT_TIMESTAMP THEN
      RAISE EXCEPTION 'Anhang benötigt einen aktiven offenen Batch';
    END IF;
    IF app.current_actor_type() <> 'CLIENT_CONTACT'
       OR batch_row.created_by_contact_id IS DISTINCT FROM app.current_actor_id()
       OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id)
       OR NEW.scan_status <> 'PENDING'
       OR NEW.storage_version_id IS NOT NULL
       OR NEW.decision <> 'PENDING_REVIEW'
       OR NEW.message_id IS NOT NULL
       OR NEW.accepted_document_id IS NOT NULL THEN
      RAISE EXCEPTION 'Anhang muss als eigener PENDING-Staging-Intent beginnen';
    END IF;
    SELECT count(*), COALESCE(sum(attachment.size_bytes), 0)
      INTO attachment_count, attachment_size
      FROM public.portal_inbox_attachment attachment
     WHERE attachment.batch_id = NEW.batch_id;
    IF attachment_count >= 10 OR attachment_size + NEW.size_bytes > 104857600 THEN
      RAISE EXCEPTION 'Upload-Batch überschreitet Datei- oder Größenlimit';
    END IF;
  ELSE
    IF ROW(NEW.id, NEW.tenant_id, NEW.client_id, NEW.batch_id,
           NEW.original_name, NEW.mime_type, NEW.storage_bucket,
           NEW.storage_key, NEW.sha256, NEW.size_bytes, NEW.position,
           NEW.created_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.tenant_id, OLD.client_id, OLD.batch_id,
           OLD.original_name, OLD.mime_type, OLD.storage_bucket,
           OLD.storage_key, OLD.sha256, OLD.size_bytes, OLD.position,
           OLD.created_at) THEN
      RAISE EXCEPTION 'Staging- und Byteidentität des Anhangs ist unveränderlich';
    END IF;
    IF OLD.message_id IS NOT NULL AND NEW.message_id IS DISTINCT FROM OLD.message_id THEN
      RAISE EXCEPTION 'Nachrichtenbindung des Anhangs ist unveränderlich';
    END IF;
    IF OLD.decision <> 'PENDING_REVIEW' AND NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'Getroffene Anhangsentscheidung ist unveränderlich';
    END IF;

    IF app.current_actor_type() = 'CLIENT_CONTACT' THEN
      IF batch_row.status <> 'OPEN'
         OR batch_row.expires_at <= CURRENT_TIMESTAMP
         OR batch_row.created_by_contact_id IS DISTINCT FROM app.current_actor_id()
         OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id)
         OR NEW.accepted_document_id IS DISTINCT FROM OLD.accepted_document_id
         OR NEW.decided_by_staff_id IS DISTINCT FROM OLD.decided_by_staff_id
         OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
         OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
         OR NEW.decision IS DISTINCT FROM OLD.decision
         OR NEW.scan_status IS DISTINCT FROM OLD.scan_status
         OR NEW.storage_version_id IS DISTINCT FROM OLD.storage_version_id THEN
        RAISE EXCEPTION 'Portal-Kontakt darf seinen offenen Staging-Anhang nur an eine Nachricht binden';
      END IF;
      IF NEW.message_id IS NOT NULL AND OLD.message_id IS NULL THEN
        IF NEW.scan_status = 'BLOCKED' THEN
          RAISE EXCEPTION 'Eine abgewiesene Datei darf nicht abgesendet werden';
        END IF;
        SELECT * INTO message_row
          FROM public.portal_inbox_message message
         WHERE message.id = NEW.message_id
           AND message.tenant_id = NEW.tenant_id
           AND message.client_id = NEW.client_id;
        IF NOT FOUND OR message_row.author_type <> 'CLIENT_CONTACT'
           OR message_row.author_id IS DISTINCT FROM app.current_actor_id()
           OR (batch_row.purpose = 'REPLY'
               AND message_row.thread_id IS DISTINCT FROM batch_row.target_thread_id) THEN
          RAISE EXCEPTION 'Anhang darf nur an die eigene passende Nachricht gebunden werden';
        END IF;
      END IF;
    ELSIF app.current_actor_type() = 'STAFF' THEN
      IF NOT app.portal_inbox_staff_access(NEW.tenant_id, NEW.client_id)
         OR batch_row.status <> 'CONSUMED'
         OR NEW.message_id IS NULL
         OR NEW.scan_status IS DISTINCT FROM OLD.scan_status
         OR NEW.storage_version_id IS DISTINCT FROM OLD.storage_version_id
         OR NEW.message_id IS DISTINCT FROM OLD.message_id THEN
        RAISE EXCEPTION 'Staff-Entscheidung benötigt aktuellen Scope und vollständige Provenienz';
      END IF;

      IF NEW.decision = 'PENDING_REVIEW' THEN
        IF OLD.decision <> 'PENDING_REVIEW'
           OR OLD.accepted_document_id IS NOT NULL
           OR NEW.accepted_document_id IS NULL
           OR NEW.decided_by_staff_id IS DISTINCT FROM OLD.decided_by_staff_id
           OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
           OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
           OR NOT EXISTS (
             SELECT 1
             FROM public.document document
             JOIN public.document_version version ON version.document_id = document.id
             WHERE document.id = NEW.accepted_document_id
               AND document.tenant_id = NEW.tenant_id
               AND document.client_id = NEW.client_id
               AND document.deleted_at IS NULL
               AND document.shared_with_client_at IS NULL
               AND version.sha256 = NEW.sha256
               AND version.scan_status = 'PENDING'
               AND version.scan_completed_at IS NULL
           ) THEN
          RAISE EXCEPTION 'PENDING-Übernahme benötigt ein passendes resumierbares Dokument';
        END IF;
      ELSIF NEW.decision IN ('ACCEPTED', 'REJECTED') THEN
        IF NEW.decided_by_staff_id IS DISTINCT FROM app.current_actor_id()
           OR NEW.decided_at IS NULL THEN
          RAISE EXCEPTION 'Staff-Entscheidung muss dem handelnden Staff zugeordnet sein';
        END IF;
      ELSE
        RAISE EXCEPTION 'Staff darf nur übernehmen oder neutral ablehnen';
      END IF;
    ELSIF app.current_actor_type() = 'SYSTEM' THEN
      IF OLD.scan_status <> 'PENDING'
         OR NEW.scan_status NOT IN ('CLEAN', 'BLOCKED')
         OR NEW.message_id IS DISTINCT FROM OLD.message_id
         OR NEW.accepted_document_id IS DISTINCT FROM OLD.accepted_document_id
         OR NEW.decided_by_staff_id IS DISTINCT FROM OLD.decided_by_staff_id
         OR NEW.decided_at IS DISTINCT FROM OLD.decided_at THEN
        RAISE EXCEPTION 'Systempfad darf nur ein offenes Scannergebnis abschließen';
      END IF;
      IF NEW.scan_status = 'BLOCKED' THEN NEW.decision := 'BLOCKED'; END IF;
    ELSE
      RAISE EXCEPTION 'Unzulässiger Akteur für Portal-Inbox-Anhang';
    END IF;

    IF NEW.decision = 'ACCEPTED' AND NOT EXISTS (
      SELECT 1
      FROM public.document document
      JOIN public.document_version version ON version.document_id = document.id
      WHERE document.id = NEW.accepted_document_id
        AND document.tenant_id = NEW.tenant_id
        AND document.client_id = NEW.client_id
        AND document.deleted_at IS NULL
        AND document.shared_with_client_at IS NULL
        AND version.sha256 = NEW.sha256
        AND version.scan_status = 'CLEAN'
    ) THEN
      RAISE EXCEPTION 'Angenommenes Archivdokument stimmt nicht mit sauberem Staging-Original überein';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.portal_inbox_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  attachment_count INTEGER;
  attachment_size BIGINT;
  message_count INTEGER;
  calculated_manifest BYTEA;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.client client
    WHERE client.id = NEW.client_id AND client.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Portal-Inbox-Mandant gehört nicht zum Tenant-Scope'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF TG_TABLE_NAME = 'portal_inbox_message' THEN
    IF TG_OP <> 'INSERT' THEN
      RAISE EXCEPTION 'Abgesendete Portal-Inbox-Nachrichten sind unveränderlich';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.portal_inbox_thread thread
      WHERE thread.id = NEW.thread_id
        AND thread.tenant_id = NEW.tenant_id
        AND thread.client_id = NEW.client_id
        AND thread.status = 'OPEN'
    ) THEN
      RAISE EXCEPTION 'Nachricht benötigt einen offenen Thread desselben Scope';
    END IF;
    IF NEW.author_type = 'CLIENT_CONTACT' THEN
      IF app.current_actor_type() <> 'CLIENT_CONTACT'
         OR NEW.author_id IS DISTINCT FROM app.current_actor_id()
         OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id) THEN
        RAISE EXCEPTION 'Portal-Nachrichtenautor stimmt nicht mit der aktiven Session überein';
      END IF;
    ELSIF NEW.author_type = 'STAFF' THEN
      IF app.current_actor_type() <> 'STAFF'
         OR NEW.author_id IS DISTINCT FROM app.current_actor_id()
         OR NOT app.portal_inbox_staff_access(NEW.tenant_id, NEW.client_id) THEN
        RAISE EXCEPTION 'Staff-Nachricht benötigt aktuelles Inbox-Recht und Mandantenzugriff';
      END IF;
    END IF;

  ELSIF TG_TABLE_NAME = 'portal_inbox_upload_batch' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.client_contact contact
      WHERE contact.id = NEW.created_by_contact_id
        AND contact.tenant_id = NEW.tenant_id
        AND contact.client_id = NEW.client_id
    ) THEN
      RAISE EXCEPTION 'Upload-Batch-Ersteller gehört nicht zum Mandanten';
    END IF;
    -- Den offenen Zielverlauf brauchen nur Anlegen und Absenden. Verwerfen und
    -- Ablaufen müssen auch gelingen, wenn die Kanzlei ihn inzwischen erledigt hat.
    IF NEW.target_thread_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR (OLD.status = 'OPEN' AND NEW.status = 'CONSUMED'))
       AND NOT EXISTS (
      SELECT 1 FROM public.portal_inbox_thread thread
      WHERE thread.id = NEW.target_thread_id
        AND thread.tenant_id = NEW.tenant_id
        AND thread.client_id = NEW.client_id
        AND thread.status = 'OPEN'
    ) THEN
      RAISE EXCEPTION 'Antwort-Batch benötigt einen offenen Zielthread';
    END IF;
    IF TG_OP = 'INSERT' THEN
      IF app.current_actor_type() <> 'CLIENT_CONTACT'
         OR NEW.created_by_contact_id IS DISTINCT FROM app.current_actor_id()
         OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id)
         OR NEW.status <> 'OPEN'
         OR NEW.expires_at > CURRENT_TIMESTAMP + INTERVAL '24 hours' THEN
        RAISE EXCEPTION 'Nur ein aktiver Portal-Kontakt darf einen eigenen 24h-Batch erzeugen';
      END IF;
    ELSE
      IF ROW(NEW.id, NEW.tenant_id, NEW.client_id, NEW.created_by_contact_id,
             NEW.purpose, NEW.target_thread_id, NEW.expires_at, NEW.created_at)
         IS DISTINCT FROM
         ROW(OLD.id, OLD.tenant_id, OLD.client_id, OLD.created_by_contact_id,
             OLD.purpose, OLD.target_thread_id, OLD.expires_at, OLD.created_at) THEN
        RAISE EXCEPTION 'Upload-Batch-Scope und Frist sind unveränderlich';
      END IF;
      IF OLD.status <> 'OPEN' AND NEW IS DISTINCT FROM OLD THEN
        RAISE EXCEPTION 'Terminaler Upload-Batch ist unveränderlich';
      END IF;
      IF app.current_actor_type() = 'CLIENT_CONTACT' THEN
        IF NEW.created_by_contact_id IS DISTINCT FROM app.current_actor_id()
           OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id)
           OR NEW.status NOT IN ('OPEN', 'CONSUMED', 'DISCARDED') THEN
          RAISE EXCEPTION 'Portal-Kontakt darf nur eigenen offenen Batch finalisieren oder verwerfen';
        END IF;
      ELSIF app.current_actor_type() = 'SYSTEM' THEN
        IF NEW.status NOT IN ('OPEN', 'EXPIRED') THEN
          RAISE EXCEPTION 'Systempfad darf nur offene Batches ablaufen lassen';
        END IF;
      ELSE
        RAISE EXCEPTION 'Upload-Batch-Status ist nicht staffseitig änderbar';
      END IF;

      IF NEW.status = 'CONSUMED' AND OLD.status = 'OPEN' THEN
        SELECT count(*), COALESCE(sum(attachment.size_bytes), 0),
               count(DISTINCT attachment.message_id),
               public.digest(
                 string_agg(
                   attachment.position::TEXT || ':' || encode(attachment.sha256, 'hex') || ':'
                   || attachment.size_bytes::TEXT || ':'
                   || replace(encode(convert_to(attachment.mime_type, 'UTF8'), 'base64'), E'\n', '') || ':'
                   || replace(encode(convert_to(attachment.original_name, 'UTF8'), 'base64'), E'\n', ''),
                   E'\n' ORDER BY attachment.position
                 ),
                 'sha256'
               )
          INTO attachment_count, attachment_size, message_count, calculated_manifest
          FROM public.portal_inbox_attachment attachment
         WHERE attachment.batch_id = NEW.id;
        IF attachment_count < 1 OR attachment_count > 10
           OR attachment_size > 104857600
           OR message_count <> 1
           OR EXISTS (
             SELECT 1 FROM public.portal_inbox_attachment attachment
             WHERE attachment.batch_id = NEW.id
               AND (
                 attachment.message_id IS NULL
                 OR attachment.scan_status = 'BLOCKED'
                 OR attachment.decision <> 'PENDING_REVIEW'
               )
           )
           OR NEW.manifest_sha256 IS DISTINCT FROM calculated_manifest THEN
          RAISE EXCEPTION 'Batch-Manifest ist unvollständig, abgewiesen oder nicht hashgebunden';
        END IF;
        IF NEW.purpose = 'REPLY' AND EXISTS (
          SELECT 1 FROM public.portal_inbox_attachment attachment
          JOIN public.portal_inbox_message message ON message.id = attachment.message_id
          WHERE attachment.batch_id = NEW.id
            AND message.thread_id IS DISTINCT FROM NEW.target_thread_id
        ) THEN
          RAISE EXCEPTION 'Antwort-Batch wurde an einen anderen Thread gebunden';
        END IF;
      END IF;
    END IF;

  ELSIF TG_TABLE_NAME = 'portal_inbox_read' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.client_contact contact
      WHERE contact.id = NEW.contact_id
        AND contact.tenant_id = NEW.tenant_id
        AND contact.client_id = NEW.client_id
    ) OR NOT EXISTS (
      SELECT 1 FROM public.portal_inbox_thread thread
      WHERE thread.id = NEW.thread_id
        AND thread.tenant_id = NEW.tenant_id
        AND thread.client_id = NEW.client_id
    ) THEN
      RAISE EXCEPTION 'Lesestand gehört nicht zu Kontakt und Thread desselben Scope';
    END IF;
    IF app.current_actor_type() = 'CLIENT_CONTACT'
       AND (NEW.contact_id IS DISTINCT FROM app.current_actor_id()
            OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id)) THEN
      RAISE EXCEPTION 'Portal-Kontakt darf nur eigenen Lesestand schreiben';
    END IF;
    IF TG_OP = 'UPDATE' AND (
      ROW(NEW.tenant_id, NEW.client_id, NEW.thread_id, NEW.contact_id)
        IS DISTINCT FROM ROW(OLD.tenant_id, OLD.client_id, OLD.thread_id, OLD.contact_id)
      OR NEW.last_read_at < OLD.last_read_at
    ) THEN
      RAISE EXCEPTION 'Lesestand-Scope ist unveränderlich und monoton';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Formularbelege: Die Abgabe bindet auch eine noch ungeprüfte Datei an ihren Inhalt. Beim
-- Abschluss der Prüfung erhält sie ihre Fassung im Speicher, sonst nichts.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.guard_form_revision_source_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF ROW(NEW.id,NEW.document_id,NEW.version_no,NEW.storage_bucket,NEW.storage_key,
        NEW.storage_version_id,NEW.sha256,NEW.size_bytes,NEW.created_at,NEW.created_by_id)
    IS DISTINCT FROM
    ROW(OLD.id,OLD.document_id,OLD.version_no,OLD.storage_bucket,OLD.storage_key,
        OLD.storage_version_id,OLD.sha256,OLD.size_bytes,OLD.created_at,OLD.created_by_id)
    -- Abschluss der Virenprüfung: Die Datei erhält ihre Fassung im Speicher, sonst nichts.
    AND NOT (OLD.scan_status = 'PENDING' AND OLD.storage_version_id IS NULL
        AND ROW(NEW.id,NEW.document_id,NEW.version_no,NEW.storage_bucket,NEW.storage_key,
                NEW.sha256,NEW.size_bytes,NEW.created_at,NEW.created_by_id)
            IS NOT DISTINCT FROM
            ROW(OLD.id,OLD.document_id,OLD.version_no,OLD.storage_bucket,OLD.storage_key,
                OLD.sha256,OLD.size_bytes,OLD.created_at,OLD.created_by_id))
    -- Hoeherstufung oder Wechsel zwischen den Buckets ohne Frist: dieselben Bytes als Kopie mit
    -- eigener Objektversion.
    AND NOT (NOT OLD.immutable
        AND (NEW.immutable
             OR (OLD.storage_bucket, NEW.storage_bucket)
                IN (('general', 'staff-private'), ('staff-private', 'general')))
        AND NEW.storage_version_id IS NOT NULL AND NEW.storage_version_id <> ''
        AND ROW(NEW.id,NEW.document_id,NEW.version_no,NEW.sha256,NEW.size_bytes,
                NEW.created_at,NEW.created_by_id)
            IS NOT DISTINCT FROM
            ROW(OLD.id,OLD.document_id,OLD.version_no,OLD.sha256,OLD.size_bytes,
                OLD.created_at,OLD.created_by_id))
    AND EXISTS(SELECT 1 FROM public.form_submission_revision_file f WHERE f.document_version_id=OLD.id)
 THEN RAISE EXCEPTION 'Submitted form source identity is immutable'; END IF;
 -- Scan results remain editable: later quarantine must still prevent downloads.
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.guard_form_submission_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE s public.form_submission; r public.form_submission_revision; v public.document_version; d public.document;
BEGIN
 IF TG_OP='UPDATE' THEN
  -- DSGVO-MANDATE-ANONYMIZATION-001: einzige Ausnahme ist das exakte Ersetzen der
  -- Antworten durch die Marke eines anonymisierten Mandats nach Fristablauf.
  IF TG_TABLE_NAME='form_submission_revision' THEN
   IF NEW.answers='{"anonymized": true}'::jsonb AND (to_jsonb(NEW)-'answers')=(to_jsonb(OLD)-'answers')
    AND EXISTS(SELECT 1 FROM public.form_submission parent WHERE parent.id=OLD.submission_id AND parent.tenant_id=OLD.tenant_id
     AND app.risk_retention_redaction_allowed(OLD.tenant_id,parent.client_id)) THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Submitted form revision is immutable';
 END IF;
 IF TG_TABLE_NAME='form_submission_revision' THEN
  SELECT * INTO s FROM public.form_submission WHERE id=NEW.submission_id FOR SHARE;
  IF s.id IS NULL OR s.tenant_id<>NEW.tenant_id OR s.status NOT IN ('SUBMITTED','REVIEWED') OR s.schema_snapshot IS DISTINCT FROM NEW.schema_snapshot OR s.answers IS DISTINCT FROM NEW.answers OR s.submitted_at IS DISTINCT FROM NEW.submitted_at OR s.submitted_by_contact IS DISTINCT FROM NEW.submitted_by_contact THEN RAISE EXCEPTION 'Revision does not match submitted form'; END IF;
 ELSE
  SELECT * INTO r FROM public.form_submission_revision WHERE id=NEW.revision_id;
  SELECT * INTO v FROM public.document_version WHERE id=NEW.document_version_id;
  SELECT * INTO d FROM public.document WHERE id=v.document_id;
  IF r.id IS NULL OR v.id IS NULL OR d.tenant_id<>r.tenant_id OR d.form_submission_id IS DISTINCT FROM r.submission_id OR d.form_field_key IS DISTINCT FROM NEW.field_key OR r.answers->NEW.field_key->>'documentId' IS DISTINCT FROM d.id::text OR v.scan_status NOT IN ('CLEAN','PENDING') OR (v.storage_version_id IS NULL AND v.immutable) OR btrim(v.storage_version_id)='' OR v.created_at>r.submitted_at OR encode(v.sha256,'hex')<>NEW.sha256 OR EXISTS(SELECT 1 FROM public.document_version newer WHERE newer.document_id=d.id AND newer.version_no>v.version_no AND newer.created_at<=r.submitted_at) THEN RAISE EXCEPTION 'Frozen form file source mismatch'; END IF;
 END IF;
 RETURN NEW;
END $function$;

-- ---------------------------------------------------------------------------
-- Lohnanlagen: BLOCKED nach einem Fund. Offen bleibt eine Anlage nur, solange die Prüfung läuft.
-- ---------------------------------------------------------------------------
ALTER TABLE public.payroll_attachment
  DROP CONSTRAINT payroll_attachment_status_check,
  ADD CONSTRAINT payroll_attachment_status_check
    CHECK (status IN ('PENDING', 'COMPLETE', 'BLOCKED'));

CREATE OR REPLACE FUNCTION app.payroll_guard_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE i RECORD; offen BOOLEAN;
BEGIN
 IF TG_TABLE_NAME='payroll_intake' THEN
  IF NOT EXISTS(SELECT 1 FROM public.client WHERE id=NEW.client_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Invalid payroll client scope'; END IF;
  IF TG_OP='UPDATE' THEN
   IF ROW(NEW.tenant_id,NEW.client_id,NEW.schema_snapshot,NEW.employee_label,NEW.created_by_staff) IS DISTINCT FROM ROW(OLD.tenant_id,OLD.client_id,OLD.schema_snapshot,OLD.employee_label,OLD.created_by_staff) THEN RAISE EXCEPTION 'Payroll source is immutable'; END IF;
   IF NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'Payroll revision conflict'; END IF;
   IF OLD.status NOT IN ('DRAFT','RETURNED') AND NEW.employer_answers IS DISTINCT FROM OLD.employer_answers THEN RAISE EXCEPTION 'Submitted employment is immutable'; END IF;
   IF app.current_actor_type()='CLIENT_CONTACT' THEN
    IF NEW.status NOT IN ('DRAFT','SUBMITTED') OR OLD.status NOT IN ('DRAFT','RETURNED')
      OR ROW(NEW.expires_at,NEW.revoked_at,NEW.employee_submitted_at,NEW.reviewed_at,NEW.reviewed_by_staff,NEW.review_note,NEW.advisor_number,NEW.client_number,NEW.personnel_number,NEW.numbers_confirmed_at)
       IS DISTINCT FROM ROW(OLD.expires_at,OLD.revoked_at,OLD.employee_submitted_at,OLD.reviewed_at,OLD.reviewed_by_staff,OLD.review_note,OLD.advisor_number,OLD.client_number,OLD.personnel_number,OLD.numbers_confirmed_at) THEN RAISE EXCEPTION 'Employer cannot change internal payroll state'; END IF;
   END IF;
  END IF;
 ELSIF TG_TABLE_NAME='payroll_attachment' AND TG_OP='UPDATE' THEN
  -- Den Vorgang prüft das Eintragen; er und alles, was von ihm abhängt, bleiben unverändert. Der
  -- Worker trägt das Ergebnis der Virenprüfung ein und darf den Vorgang nicht lesen.
  IF OLD.status<>'PENDING' OR ROW(NEW.intake_id,NEW.tenant_id,NEW.audience,NEW.uploaded_by,NEW.revision,NEW.filename,NEW.mime_type,NEW.storage_bucket,NEW.storage_key,NEW.sha256,NEW.size_bytes) IS DISTINCT FROM ROW(OLD.intake_id,OLD.tenant_id,OLD.audience,OLD.uploaded_by,OLD.revision,OLD.filename,OLD.mime_type,OLD.storage_bucket,OLD.storage_key,OLD.sha256,OLD.size_bytes) THEN RAISE EXCEPTION 'Payroll attachment is immutable'; END IF;
 ELSE
  EXECUTE format('SELECT * FROM %I.payroll_intake WHERE id=$1', app.read_schema()) INTO i USING NEW.intake_id;
  IF i.id IS NULL OR i.tenant_id<>NEW.tenant_id THEN RAISE EXCEPTION 'Invalid payroll scope'; END IF;
  IF TG_TABLE_NAME='payroll_employee_data' THEN
   -- PAYROLL-INTAKE-001: Angaben der beschäftigten Person nur bis zu deren Abgabe und erst wieder nach Rückgabe.
   -- Der Status allein genügt nicht: Speichert der Arbeitgeber ohne Abgabe, steht der Fall trotz abgegebenem Teil auf DRAFT.
   offen:=i.status IN ('DRAFT','RETURNED') AND i.employee_submitted_at IS NULL;
   IF (TG_OP='INSERT' AND NOT offen AND NEW.answers<>'{}'::jsonb)
     OR (TG_OP='UPDATE' AND app.festschreibung_abweichungen(to_jsonb(OLD),to_jsonb(NEW),CASE WHEN offen THEN ARRAY['answers'] ELSE '{}'::text[] END)<>'{}')
   THEN RAISE EXCEPTION 'Submitted employee answers are immutable'; END IF;
  END IF;
  IF TG_TABLE_NAME='payroll_employer_grant' THEN
   IF NOT EXISTS(SELECT 1 FROM public.client_contact c WHERE c.id=NEW.contact_id AND c.tenant_id=i.tenant_id AND c.client_id=i.client_id) THEN RAISE EXCEPTION 'Invalid employer contact'; END IF;
  END IF;
  IF TG_TABLE_NAME='payroll_employee_invite' THEN
   IF NEW.expires_at>i.expires_at THEN RAISE EXCEPTION 'Invite exceeds intake deadline'; END IF;
   IF TG_OP='UPDATE' AND ROW(NEW.intake_id,NEW.tenant_id,NEW.token_hash,NEW.expires_at) IS DISTINCT FROM ROW(OLD.intake_id,OLD.tenant_id,OLD.token_hash,OLD.expires_at) THEN RAISE EXCEPTION 'Invite is immutable'; END IF;
  END IF;
  IF TG_TABLE_NAME='payroll_attachment' THEN
   IF NEW.status<>'PENDING' THEN RAISE EXCEPTION 'Upload requires a pending journal'; END IF;
   IF NEW.revision>i.revision OR NEW.storage_key NOT LIKE 'tenants/'||i.tenant_id::text||'/none/%' THEN RAISE EXCEPTION 'Invalid payroll upload intent'; END IF;
  END IF;
  IF TG_TABLE_NAME='payroll_export' THEN
   IF NEW.attachment_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.payroll_attachment a WHERE a.id=NEW.attachment_id AND a.intake_id=i.id AND a.tenant_id=i.tenant_id AND a.revision=NEW.revision AND a.audience='STAFF') THEN RAISE EXCEPTION 'Export artifact scope mismatch'; END IF;
   IF TG_OP='UPDATE' AND (ROW(NEW.tenant_id,NEW.intake_id,NEW.revision,NEW.kind,NEW.explanation,NEW.created_by_staff) IS DISTINCT FROM ROW(OLD.tenant_id,OLD.intake_id,OLD.revision,OLD.kind,OLD.explanation,OLD.created_by_staff) OR (OLD.attachment_id IS NOT NULL AND NEW.attachment_id IS DISTINCT FROM OLD.attachment_id) OR OLD.status<>'PENDING') THEN RAISE EXCEPTION 'Export history is immutable'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $function$;

CREATE POLICY payroll_attachment_system_select ON public.payroll_attachment FOR SELECT
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = 'SYSTEM'
    AND audience <> 'STAFF'
  );
CREATE POLICY payroll_attachment_system_update ON public.payroll_attachment FOR UPDATE
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = 'SYSTEM'
    AND audience <> 'STAFF'
    AND status = 'PENDING'
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND (SELECT app.current_actor_type()) = 'SYSTEM'
    AND status IN ('COMPLETE', 'BLOCKED')
  );

DROP FUNCTION app.payroll_guest_upload_finish(text, uuid, text);

CREATE OR REPLACE FUNCTION app.payroll_guest_upload_intent(p_session text, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_vorgang public.payroll_intake;
  v_sitzung UUID;
  v_anlage UUID;
  v_schluessel TEXT := p_data ->> 'storageKey';
BEGIN
  SELECT * INTO v_vorgang FROM public.payroll_intake vorgang
   WHERE vorgang.id = app.payroll_guest_intake(p_session) FOR UPDATE;
  IF v_vorgang.id IS NULL
     OR v_vorgang.status NOT IN ('DRAFT', 'RETURNED')
     OR v_vorgang.employee_submitted_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  IF (SELECT count(*) FROM public.payroll_attachment anlage
       WHERE anlage.intake_id = v_vorgang.id AND anlage.audience = 'EMPLOYEE') >= 20 THEN
    RAISE EXCEPTION 'Attachment limit';
  END IF;
  -- Dieselbe Form wie app.kontakt_speicherort_frei. Den Schlüssel einer anderen Datei darf der
  -- Gast nicht nennen: Der Worker läse und löschte sie.
  IF COALESCE(v_schluessel !~ ('^tenants/' || v_vorgang.tenant_id::text
        || '/none/\d{4}/\d{2}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.bin$'), TRUE)
     OR EXISTS (SELECT 1 FROM public.document_version t
                 WHERE t.storage_bucket = 'general' AND t.storage_key = v_schluessel)
     OR EXISTS (SELECT 1 FROM public.portal_inbox_attachment t
                 WHERE t.storage_bucket = 'general' AND t.storage_key = v_schluessel)
     OR EXISTS (SELECT 1 FROM public.storage_orphan t
                 WHERE t.storage_bucket = 'general' AND t.storage_key = v_schluessel) THEN
    RAISE EXCEPTION 'Speicherort der Lohnanlage ist nicht zulässig' USING ERRCODE = 'check_violation';
  END IF;
  SELECT sitzung.id INTO v_sitzung FROM public.payroll_guest_session sitzung
   WHERE sitzung.token_hash = p_session;
  INSERT INTO public.payroll_attachment (
    tenant_id, intake_id, audience, uploaded_by, revision, filename, mime_type,
    storage_bucket, storage_key, sha256, size_bytes)
  VALUES (
    v_vorgang.tenant_id, v_vorgang.id, 'EMPLOYEE', v_sitzung, v_vorgang.revision,
    p_data ->> 'filename', p_data ->> 'mimeType', 'general', v_schluessel,
    p_data ->> 'sha256', (p_data ->> 'sizeBytes')::bigint)
  RETURNING id INTO v_anlage;
  RETURN v_anlage;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Ausgabe eines Assistenten: fertig, sobald ihre Datei geprüft ist
-- ---------------------------------------------------------------------------
CREATE POLICY client_assistance_output_system_select ON public.client_assistance_output FOR SELECT
  USING (
    (SELECT app.current_actor_type()) = 'SYSTEM'
    AND EXISTS (SELECT 1 FROM public.client_assistance_revision revision
                 WHERE revision.id = client_assistance_output.revision_id)
  );
CREATE POLICY client_assistance_output_system_update ON public.client_assistance_output FOR UPDATE
  USING (
    (SELECT app.current_actor_type()) = 'SYSTEM'
    AND status = 'PENDING'
    AND EXISTS (SELECT 1 FROM public.client_assistance_revision revision
                 WHERE revision.id = client_assistance_output.revision_id)
  )
  WITH CHECK ((SELECT app.current_actor_type()) = 'SYSTEM' AND status = 'READY');

-- ---------------------------------------------------------------------------
-- Quittung im Posteingang: auch ungeprüfte und abgewiesene Anlagen, abrufbar nur geprüfte
-- ---------------------------------------------------------------------------
DROP FUNCTION app.portal_inbox_attachment_contact_access(uuid);
DROP FUNCTION app.portal_inbox_attachment_receipts(uuid, uuid);
CREATE FUNCTION app.portal_inbox_attachment_receipts(p_tenant_id uuid, p_thread_id uuid)
 RETURNS TABLE(attachment_id uuid, message_id uuid, original_name text, mime_type text, size_bytes bigint, decision public.portal_inbox_attachment_decision, rejection_reason text, decided_at timestamp with time zone, download_allowed boolean, scan_status public.portal_inbox_attachment_scan_status)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  thread_client_id UUID;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
     OR app.current_tenant_id() IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'Nur ein tenantgebundener Portal-Kontakt darf Inbox-Quittungen lesen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT thread.client_id INTO thread_client_id
    FROM public.portal_inbox_thread thread
   WHERE thread.id = p_thread_id
     AND thread.tenant_id = p_tenant_id;
  IF NOT FOUND OR NOT app.portal_inbox_contact_access(p_tenant_id, thread_client_id) THEN
    RAISE EXCEPTION 'Inbox-Thread gehört nicht zum aktuellen Portal-Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
    SELECT attachment.id,
           attachment.message_id,
           attachment.original_name::TEXT,
           attachment.mime_type::TEXT,
           attachment.size_bytes,
           attachment.decision,
           CASE WHEN attachment.decision = 'REJECTED'
             THEN attachment.rejection_reason::TEXT ELSE NULL END,
           attachment.decided_at,
           attachment.decision IN ('PENDING_REVIEW', 'ACCEPTED')
             AND attachment.scan_status = 'CLEAN',
           attachment.scan_status
      FROM public.portal_inbox_attachment attachment
      JOIN public.portal_inbox_upload_batch batch
        ON batch.id = attachment.batch_id
       AND batch.tenant_id = attachment.tenant_id
       AND batch.client_id = attachment.client_id
      JOIN public.portal_inbox_message message
        ON message.id = attachment.message_id
       AND message.tenant_id = attachment.tenant_id
       AND message.client_id = attachment.client_id
     WHERE attachment.tenant_id = p_tenant_id
       AND attachment.client_id = thread_client_id
       AND message.thread_id = p_thread_id
       AND batch.status = 'CONSUMED'
     ORDER BY message.created_at, attachment.position, attachment.id;
END;
$function$;
REVOKE ALL ON FUNCTION app.portal_inbox_attachment_receipts(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_inbox_attachment_receipts(uuid, uuid)
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

-- ---------------------------------------------------------------------------
-- DSGVO-Pakete: Umzug in den Bucket, den das Portal nicht erreicht
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.guard_dsgvo_export()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- DSGVO-CONTACT-EXPORT-001 (Welle 15, P-11): Auftrag der Worker-Erzeugung
  -- eines Kontaktpakets. Er gehört zu genau einem offenen Auskunfts- oder
  -- Portabilitätsantrag desselben Tenants über diesen Kontakt; Identität und
  -- ein fertiges Ergebnis sind unveränderlich, der Status läuft nur vorwärts.
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'REQUESTED' OR NOT EXISTS (
      SELECT 1
        FROM public.dsgvo_request r
       WHERE r.id = NEW.request_id
         AND r.tenant_id = NEW.tenant_id
         AND r.subject_type = 'CLIENT_CONTACT'
         AND r.subject_ref_id = NEW.contact_id
         AND r.type IN ('ACCESS', 'PORTABILITY')
         AND r.status IN ('RECEIVED', 'IN_PROGRESS')
    ) THEN
      RAISE EXCEPTION 'dsgvo_export: kein offener Auskunftsantrag dieses Tenants für den Kontakt'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.tenant_id, NEW.request_id, NEW.contact_id, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.request_id, OLD.contact_id, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION 'dsgvo_export: Auftragsidentität ist unveränderlich'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT (
    (OLD.status = 'REQUESTED' AND NEW.status IN ('REQUESTED', 'RUNNING', 'FAILED'))
    OR (OLD.status = 'RUNNING' AND NEW.status IN ('RUNNING', 'DONE', 'FAILED'))
    OR (OLD.status IN ('DONE', 'FAILED') AND NEW.status = OLD.status)
  ) THEN
    RAISE EXCEPTION 'dsgvo_export: unzulässiger Statuswechsel % -> %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  -- Nach dem Ende bleibt der Vermerk, dass das überholte Paket gelöscht ist. Ein Paket aus der
  -- Zeit vor `staff-private` zieht einmal dorthin um, mit demselben Schlüssel und Inhalt.
  IF OLD.status IN ('DONE', 'FAILED')
     AND app.festschreibung_abweichungen(
           to_jsonb(OLD), to_jsonb(NEW),
           CASE WHEN OLD.storage_bucket = 'general' AND NEW.storage_bucket = 'staff-private'
             THEN ARRAY['updated_at', 'storage_bucket', 'storage_version_id']
             ELSE ARRAY['updated_at'] END,
           CASE WHEN OLD.status = 'DONE' THEN ARRAY['object_deleted_at'] ELSE '{}'::text[] END
         ) <> '{}' THEN
    RAISE EXCEPTION 'dsgvo_export: abgeschlossener Auftrag ist unveränderlich'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

-- ---------------------------------------------------------------------------
-- Offene Prüfungen findet der Worker über den Schlüssel im Eingang.
-- ---------------------------------------------------------------------------
CREATE INDEX document_version_ungeprueft_idx
  ON public.document_version (storage_key) WHERE scan_status = 'PENDING';

-- ---------------------------------------------------------------------------
-- Speicherorte: nur Buckets der Anwendung und nur Schlüssel in kanonischer Form. Der
-- Objektspeicher fasst doppelte Schrägstriche zusammen; zwei Schreibweisen wären für die
-- Bereinigung zwei Dateien. Neue Zeilen gelten sofort, der Bestand wird geprüft. Hat eine
-- Kanzlei dort eine abweichende Zeile, meldet das Update sie und läuft weiter; ändern lässt sich
-- diese Zeile dann nur noch zusammen mit ihrem Speicherort.
-- ---------------------------------------------------------------------------
DO $check$
DECLARE
  k_buckets CONSTANT TEXT := $s$ IN ('gobd', 'gwg', 'general', 'staff-private')$s$;
  k_pfad CONSTANT TEXT := $s$(/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$$s$;
  k_uuid CONSTANT TEXT := '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}';
  v_regel RECORD;
BEGIN
  FOR v_regel IN
    SELECT tabelle, spalten.bucket, spalten.schluessel, muster
      FROM (VALUES
        ('document_version', 'storage_bucket', 'storage_key',
          format('%L', '^tenants/' || k_uuid || '/(none|gwg|gobd)' || k_pfad)),
        ('payroll_attachment', 'storage_bucket', 'storage_key',
          format('(''^tenants/'' || tenant_id::text || %L)', '/none' || k_pfad)),
        ('portal_inbox_attachment', 'storage_bucket', 'storage_key',
          format('(''^tenants/'' || tenant_id::text || %L)', '/none' || k_pfad)),
        ('storage_orphan', 'storage_bucket', 'storage_key',
          format('(''^tenants/'' || tenant_id::text || %L)', '/(none|gwg|gobd|audit-archive)' || k_pfad)),
        ('dsgvo_export', 'storage_bucket', 'storage_key',
          format('(''^tenants/'' || tenant_id::text || %L)', '/none' || k_pfad)),
        ('audit_archive', 'storage_bucket', 'storage_key',
          format('(''^tenants/'' || tenant_id::text || %L)', '/audit-archive' || k_pfad)),
        ('risk_analysis', 'raw_result_bucket', 'raw_result_key',
          format('(''^(tenants/'' || tenant_id::text || ''/(none|gobd)|risk-raw/'' || tenant_id::text || %L)', ')' || k_pfad)),
        ('risk_analysis', 'archive_bucket', 'archive_key',
          format('(''^(tenants/'' || tenant_id::text || ''/(none|gobd)|risk-archive/'' || tenant_id::text || %L)', ')' || k_pfad)),
        -- Anhänge eingehender E-Mails liegen vor der Übernahme immer im Bucket `general`.
        ('inbound_attachment', NULL, 'storage_key',
          format('%L', '^' || k_uuid || '/inbound-staging/' || k_uuid || '/[0-9a-f]{64}$'))
      ) AS spalten(tabelle, bucket, schluessel, muster)
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s%I ~ %s) NOT VALID',
      v_regel.tabelle, v_regel.tabelle || '_' || v_regel.schluessel || '_ort_check',
      CASE WHEN v_regel.bucket IS NULL THEN ''
           ELSE format('%I', v_regel.bucket) || k_buckets || ' AND ' END,
      v_regel.schluessel, v_regel.muster);
    BEGIN
      EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I',
        v_regel.tabelle, v_regel.tabelle || '_' || v_regel.schluessel || '_ort_check');
    EXCEPTION WHEN check_violation THEN
      RAISE WARNING 'Tabelle % enthält einen Speicherort außerhalb der erwarteten Form (%). Bitte prüfen.',
        v_regel.tabelle, v_regel.schluessel;
    END;
  END LOOP;
END;
$check$;

COMMIT;
