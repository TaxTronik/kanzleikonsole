-- Fachkatalog: YEAR-END-CAMPAIGN-001, DOC-VERSION-IMMUTABILITY-001
-- Dateien aus Portalformularen (Schutzstufe Ohne) liegen im Bucket `general`. Er
-- ist nicht versioniert (infra/scripts/init-storage.sh), S3 vergibt dort keine
-- Objektversion. Der Trigger verlangte trotzdem eine: Ein eingereichtes
-- Kampagnenformular mit Datei ließ sich nie zurückgeben.
-- Die Identität steht fest: Dokumentversion, Größe und SHA-256; der Schlüssel wird
-- nur einmal beschrieben, und jeder Abruf prüft beide. Eine geschützte Fassung
-- braucht weiterhin ihre konkrete Objektversion, eine leere Kennung ist keine.
-- Die Prüfung wird nur gelockert; der bisherige Stand der Anwendung läuft weiter.
--
-- Aufwand beim Deploy: ersetzt nur die Triggerfunktion.
BEGIN;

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
  IF r.id IS NULL OR v.id IS NULL OR d.tenant_id<>r.tenant_id OR d.form_submission_id IS DISTINCT FROM r.submission_id OR d.form_field_key IS DISTINCT FROM NEW.field_key OR r.answers->NEW.field_key->>'documentId' IS DISTINCT FROM d.id::text OR v.scan_status<>'CLEAN' OR (v.storage_version_id IS NULL AND v.immutable) OR btrim(v.storage_version_id)='' OR v.created_at>r.submitted_at OR encode(v.sha256,'hex')<>NEW.sha256 OR EXISTS(SELECT 1 FROM public.document_version newer WHERE newer.document_id=d.id AND newer.version_no>v.version_no AND newer.created_at<=r.submitted_at) THEN RAISE EXCEPTION 'Frozen form file source mismatch'; END IF;
 END IF;
 RETURN NEW;
END $function$;

COMMIT;
