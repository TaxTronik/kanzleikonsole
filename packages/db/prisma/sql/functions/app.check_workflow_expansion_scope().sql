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
