-- DSGVO-REQUEST-EVIDENCE-001, DSGVO-CONTACT-EXPORT-001, SP-02.
--
-- Abgeschlossener Antrag: Auch die Kennung ist jetzt fest. Die Statusmatrix der
-- Anwendung gilt auch in der Datenbank; IN_PROGRESS -> RECEIVED nutzte kein Weg.
-- Beendeter Export: Offen bleibt nur der Löschvermerk für ein überholtes Paket.
-- Rückfrage an den Mandanten: Kennung und Anlagezeitpunkt sind jetzt fest.
--
-- Bestandszeilen brauchen keine Prüfung: Kein Ablauf ändert eine Spalte, die hier
-- hinzukommt, und offene Anträge behalten jeden Wechsel, den die Anwendung anbietet.
BEGIN;

-- ACCESS-TENANT-RLS-001: Woraus ein Trigger ohne Eigentümerrecht Inhalte liest. taxtronik_portal
-- hat an den Tabellen nur Kennungen und liest über die Sichten im Schema portal.
CREATE FUNCTION app.read_schema()
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE current_user WHEN 'taxtronik_portal' THEN 'portal' ELSE 'public' END;
$function$;

REVOKE ALL ON FUNCTION app.read_schema() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.read_schema() TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.protect_dsgvo_terminal_evidence()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  abweichungen TEXT[];
BEGIN
  IF TG_OP = 'UPDATE'
     AND (
       NEW."result_document_id" IS DISTINCT FROM OLD."result_document_id"
       OR NEW."result_sha256" IS DISTINCT FROM OLD."result_sha256"
     )
     AND NEW."result_reviewed_at" IS NOT DISTINCT FROM OLD."result_reviewed_at"
     AND NEW."result_reviewed_by" IS NOT DISTINCT FROM OLD."result_reviewed_by" THEN
    NEW."result_reviewed_at" := NULL;
    NEW."result_reviewed_by" := NULL;
  END IF;

  IF NEW."result_document_id" IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public."document" d
       WHERE d."id" = NEW."result_document_id"
         AND d."tenant_id" = NEW."tenant_id"
         AND d."deleted_at" IS NULL
     ) THEN
    RAISE EXCEPTION 'DSGVO-Ergebnisdokument fehlt oder gehört zu einem anderen Tenant.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- DSGVO-REQUEST-EVIDENCE-001: Nach dem Abschluss ist jede Spalte fest.
    IF OLD."status" IN ('COMPLETED', 'REJECTED') THEN
      abweichungen := app.festschreibung_abweichungen(
        to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at']);
      IF abweichungen <> '{}' THEN
        RAISE EXCEPTION 'Abgeschlossener DSGVO-Nachweis ist unveränderlich.'
          USING ERRCODE = 'restrict_violation',
                DETAIL = 'Spalten: ' || array_to_string(abweichungen, ', ');
      END IF;
    -- Dieselbe Matrix wie validateDsgvoStatusEvidence.
    ELSIF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
      (OLD."status" = 'RECEIVED' AND NEW."status" IN ('IN_PROGRESS', 'COMPLETED', 'REJECTED'))
      OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" IN ('COMPLETED', 'REJECTED'))
    ) THEN
      RAISE EXCEPTION 'DSGVO-Antrag: Statuswechsel % → % ist nicht zulässig.', OLD."status", NEW."status"
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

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
  -- Nach dem Ende bleibt nur der Vermerk, dass das überholte Paket gelöscht ist.
  IF OLD.status IN ('DONE', 'FAILED')
     AND app.festschreibung_abweichungen(
           to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at'],
           CASE WHEN OLD.status = 'DONE' THEN ARRAY['object_deleted_at'] ELSE '{}'::text[] END
         ) <> '{}' THEN
    RAISE EXCEPTION 'dsgvo_export: abgeschlossener Auftrag ist unveränderlich'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION app.check_workflow_expansion_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE unveraendert BOOLEAN;
BEGIN
 IF TG_TABLE_NAME='year_end_campaign' THEN
   IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Campaign revision is immutable'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.form_template WHERE id=NEW.template_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Campaign template scope mismatch'; END IF;
 ELSIF TG_TABLE_NAME='year_end_campaign_entry' THEN
   IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Campaign allocation is immutable'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.year_end_campaign c JOIN public.form_submission s ON s.id=NEW.submission_id JOIN public.request r ON r.id=NEW.request_id WHERE c.id=NEW.campaign_id AND c.tenant_id=NEW.tenant_id AND s.tenant_id=NEW.tenant_id AND s.client_id=NEW.client_id AND r.tenant_id=NEW.tenant_id AND r.client_id=NEW.client_id AND r.form_submission_id=s.id AND s.schema_snapshot=c.schema_snapshot) THEN RAISE EXCEPTION 'Campaign allocation scope mismatch'; END IF;
 ELSE
   IF TG_OP='INSERT' THEN
    IF NEW.status<>'OPEN' OR NEW.response IS NOT NULL OR NEW.responded_at IS NOT NULL OR NEW.reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'Interaction must start open'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.client_contact c JOIN public.request r ON r.id=NEW.request_id WHERE c.id=NEW.contact_id AND c.tenant_id=NEW.tenant_id AND c.client_id=NEW.client_id AND c.active AND r.client_id=NEW.client_id AND r.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Interaction scope mismatch'; END IF;
    IF NEW.kind='NOTICE' AND NOT EXISTS(SELECT 1 FROM public.tax_notice WHERE id=NEW.source_id AND tenant_id=NEW.tenant_id AND client_id=NEW.client_id) THEN RAISE EXCEPTION 'Notice scope mismatch'; END IF;
    IF NEW.kind='FEEDBACK' AND NOT EXISTS(SELECT 1 FROM public.workflow_instance WHERE id=NEW.source_id AND tenant_id=NEW.tenant_id AND client_id=NEW.client_id AND status='COMPLETED') THEN RAISE EXCEPTION 'Milestone is not complete'; END IF;
   ELSE
    -- Antwort und Sichtung haben unten eigene Regeln; jede andere Spalte steht ab der Anlage fest.
    IF app.festschreibung_abweichungen(to_jsonb(OLD),to_jsonb(NEW),ARRAY['status','response','message','responded_at','reviewed_at','reviewed_by_staff'])<>'{}' THEN RAISE EXCEPTION 'Interaction snapshot is immutable'; END IF;
    IF app.current_actor_type()<>'CLIENT_CONTACT' AND ROW(NEW.response,NEW.message,NEW.responded_at) IS DISTINCT FROM ROW(OLD.response,OLD.message,OLD.responded_at) THEN RAISE EXCEPTION 'Only designated contact may respond'; END IF;
    IF OLD.status<>'OPEN' AND ROW(NEW.response,NEW.message,NEW.responded_at,NEW.status) IS DISTINCT FROM ROW(OLD.response,OLD.message,OLD.responded_at,OLD.status) THEN RAISE EXCEPTION 'Response is immutable'; END IF;
    IF app.current_actor_type()='CLIENT_CONTACT' THEN
      IF OLD.status<>'OPEN' OR NEW.status<>'RESPONDED' OR OLD.expires_at<=CURRENT_TIMESTAMP OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at OR NEW.reviewed_by_staff IS DISTINCT FROM OLD.reviewed_by_staff THEN RAISE EXCEPTION 'Invalid interaction response'; END IF;
      PERFORM id FROM public.request WHERE id=NEW.request_id AND status IN ('OPEN','IN_PROGRESS') FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Interaction request is closed'; END IF;
      NEW.responded_at:=CURRENT_TIMESTAMP;
      IF NEW.kind='NOTICE' THEN
        EXECUTE format($q$SELECT EXISTS(
          SELECT 1 FROM %1$I.tax_notice n JOIN %1$I.document d ON d.id=n.document_id JOIN %1$I.document_version v ON v.document_id=d.id
           WHERE n.id=$1 AND n.status='GEPRUEFT' AND n.updated_at=$2 AND d.shared_with_client_at IS NOT NULL AND d.deleted_at IS NULL AND v.id=$3
             AND NOT EXISTS(SELECT 1 FROM %1$I.document_version newer WHERE newer.document_id=d.id AND newer.version_no>v.version_no))$q$, app.read_schema())
          INTO unveraendert USING NEW.source_id,(NEW.snapshot->>'noticeUpdatedAt')::timestamptz,(NEW.snapshot->>'documentVersionId')::uuid;
        IF NOT unveraendert THEN RAISE EXCEPTION 'Notice revision changed'; END IF;
      END IF;
    END IF;
   END IF;
 END IF;
 RETURN NEW;
END $function$;

COMMIT;
