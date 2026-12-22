-- DSGVO-MANDATE-ANONYMIZATION-001 / RISK-ARCHIVE-SNAPSHOT-001.
--
-- Die bestätigte Anonymisierung einer natürlichen Person ließ Freitext in
-- geschützten Datensätzen stehen. Drei Schutzfunktionen erhalten dafür eine eng
-- begrenzte Ausnahme mit genau einem Zielbild je Tabelle:
--   * risk_analysis (archiviert): zusätzlich title = NULL.
--   * risk_marking (archiviert): zusätzlich kontrolle und label = NULL sowie der
--     frei vergebene Begriff einer BERATER-Markierung = 'Anonymisiert'.
--   * form_submission_revision: answers = {"anonymized": true}.
-- Jede andere Abweichung bleibt gesperrt. Die Ausnahme verlangt wie bisher
-- app.risk_retention_redaction_allowed: aktive ADMIN-/PARTNER-Person, NATPERS mit
-- Anonymisierungsvermerk und abgelaufene Zehnjahresfrist ab Mandatsende.
--
-- taxtronik_app erhält kein UPDATE auf form_submission_revision. Das Ersetzen läuft
-- über app.anonymize_client_form_revisions, die dieselbe Bedingung selbst prüft und
-- nur die Zahl der geänderten Zeilen zurückgibt.
--
-- Bestand: Bereits anonymisierte Mandate werden hier nicht verändert. Die Funktion
-- braucht eine handelnde Person und einen Auditnachweis; der Nachlauf läuft deshalb
-- bestätigt über /staff/admin/dsgvo-retention.
--
-- Rollender Betrieb: Eine noch laufende ältere Web-Version leert title, kontrolle
-- und label nicht mit. Stehen dort bei einer archivierten Analyse Angaben, lehnt der
-- Schutz ihre Anonymisierung ab und die ganze Transaktion wird zurückgerollt; nach
-- dem Wechsel der Version gelingt sie.
BEGIN;

CREATE OR REPLACE FUNCTION app.guard_risk_analysis_archive()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Tenant teardown cascades are an administrative lifecycle, not editing an
    -- individual archived analysis. The parent tenant is already absent then.
    IF OLD.archived_at IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenant WHERE id = OLD.tenant_id) THEN
      RAISE EXCEPTION 'Archived risk analysis is immutable' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.archived_at IS NOT NULL OR NEW.archive_bucket IS NOT NULL OR NEW.archive_key IS NOT NULL THEN
      RAISE EXCEPTION 'New risk analysis must start unarchived' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'Risk analysis identity is immutable' USING ERRCODE = 'restrict_violation';
  END IF;

  IF OLD.archived_at IS NOT NULL THEN
    -- Confidentiality is live access policy and deliberately outside the snapshot.
    IF (to_jsonb(NEW) - 'vertraulich') = (to_jsonb(OLD) - 'vertraulich') THEN
      RETURN NEW;
    END IF;
    IF NEW.source_text = '' AND NEW.source_doc IS NULL AND NEW.title IS NULL
      AND (to_jsonb(NEW) - ARRAY['source_text', 'source_doc', 'title']) =
          (to_jsonb(OLD) - ARRAY['source_text', 'source_doc', 'title'])
      AND app.risk_retention_redaction_allowed(OLD.tenant_id, OLD.client_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Archived risk analysis is immutable' USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.archived_at IS NOT NULL THEN
    IF NEW.archive_bucket IS NULL OR NEW.archive_key IS NULL
      OR (to_jsonb(NEW) - ARRAY['archived_at', 'archive_bucket', 'archive_key']) <>
         (to_jsonb(OLD) - ARRAY['archived_at', 'archive_bucket', 'archive_key']) THEN
      RAISE EXCEPTION 'Archive transition may only bind an unchanged risk analysis'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW.archive_bucket IS DISTINCT FROM OLD.archive_bucket OR NEW.archive_key IS DISTINCT FROM OLD.archive_key THEN
    RAISE EXCEPTION 'Risk archive pointer requires archive transition' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION app.guard_risk_marking_archive()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
DECLARE
  parent_id UUID;
  parent_tenant UUID;
  parent_archived TIMESTAMPTZ;
  parent_client UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id
    OR NEW.analysis_id IS DISTINCT FROM OLD.analysis_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id) THEN
    RAISE EXCEPTION 'Risk marking identity is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    parent_id := OLD.analysis_id;
    parent_tenant := OLD.tenant_id;
  ELSE
    parent_id := NEW.analysis_id;
    parent_tenant := NEW.tenant_id;
  END IF;

  -- Serializes inserts/updates/deletes with snapshot reads and final CAS. After
  -- waiting PostgreSQL reads the committed parent version, including archived_at.
  SELECT archived_at, client_id INTO parent_archived, parent_client
    FROM public.risk_analysis WHERE id = parent_id AND tenant_id = parent_tenant FOR UPDATE;
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; -- parent/tenant cascade
    RAISE EXCEPTION 'Risk analysis not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF parent_archived IS NOT NULL THEN
    IF TG_OP = 'UPDATE' THEN
      IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
      IF NEW.matched_text = '' AND NEW.notiz IS NULL
        AND NEW.kontrolle IS NULL AND NEW.label IS NULL
        AND (NEW.begriff = OLD.begriff
          OR (OLD.herkunft = 'BERATER' AND NEW.begriff = 'Anonymisiert'))
        AND (to_jsonb(NEW)
              - ARRAY['matched_text', 'notiz', 'kontrolle', 'label', 'begriff', 'updated_at']) =
            (to_jsonb(OLD)
              - ARRAY['matched_text', 'notiz', 'kontrolle', 'label', 'begriff', 'updated_at'])
        AND app.risk_retention_redaction_allowed(parent_tenant, parent_client) THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Archived risk marking is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$function$;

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
  IF r.id IS NULL OR v.id IS NULL OR d.tenant_id<>r.tenant_id OR d.form_submission_id IS DISTINCT FROM r.submission_id OR d.form_field_key IS DISTINCT FROM NEW.field_key OR r.answers->NEW.field_key->>'documentId' IS DISTINCT FROM d.id::text OR v.scan_status<>'CLEAN' OR v.storage_version_id IS NULL OR v.created_at>r.submitted_at OR encode(v.sha256,'hex')<>NEW.sha256 OR EXISTS(SELECT 1 FROM public.document_version newer WHERE newer.document_id=d.id AND newer.version_no>v.version_no AND newer.created_at<=r.submitted_at) THEN RAISE EXCEPTION 'Frozen form file source mismatch'; END IF;
 END IF;
 RETURN NEW;
END $function$;

CREATE FUNCTION app.anonymize_client_form_revisions(p_client_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
DECLARE
  v_tenant uuid := app.current_tenant_id();
  v_count integer;
BEGIN
  IF p_client_id IS NULL
    OR NOT COALESCE(app.risk_retention_redaction_allowed(v_tenant, p_client_id), FALSE) THEN
    RAISE EXCEPTION 'Form revision anonymization is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.form_submission_revision revision
     SET answers = '{"anonymized": true}'::jsonb
    FROM public.form_submission submission
   WHERE submission.id = revision.submission_id
     AND submission.tenant_id = v_tenant
     AND submission.client_id = p_client_id
     AND revision.tenant_id = v_tenant
     AND revision.answers IS DISTINCT FROM '{"anonymized": true}'::jsonb;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$function$;

REVOKE ALL ON FUNCTION app.anonymize_client_form_revisions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.anonymize_client_form_revisions(uuid) TO taxtronik_app, taxtronik_owner;

COMMIT;
