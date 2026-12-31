CREATE OR REPLACE FUNCTION app.guard_assistance_external_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
DECLARE gueltig BOOLEAN;
BEGIN
 IF TG_OP='UPDATE' AND app.gwg_vernichtung_loest_verweis(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 -- Nach der Vernichtung der Fassung bleibt ihre Prüfsumme stehen.
 IF (NEW.external_document_version_id IS NULL)<>(NEW.external_document_hash IS NULL)
  AND NOT (TG_OP='UPDATE' AND NEW.external_document_version_id IS NULL AND OLD.external_document_version_id IS NULL AND NEW.external_document_hash IS NOT DISTINCT FROM OLD.external_document_hash) THEN RAISE EXCEPTION 'incomplete external document'; END IF;
 IF NEW.external_document_version_id IS NOT NULL THEN
  EXECUTE format($q$SELECT EXISTS(
    SELECT 1 FROM %1$I.document_version v JOIN %1$I.document d ON d.id=v.document_id
     WHERE v.id=$1 AND d.tenant_id=$2 AND d.client_id=$3 AND d.deleted_at IS NULL AND d.gwg_destroyed_at IS NULL AND d.gwg_destruction_requested_at IS NULL
       AND d.classification NOT IN('GWG_EVIDENCE','STAFF_PRIVATE','PERSONNEL') AND NOT d.requires_payroll_access
       AND COALESCE(v.mime_type,d.mime_type)='application/vnd.openxmlformats-officedocument.wordprocessingml.document'
       AND v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL AND encode(v.sha256,'hex')=$4
       AND (app.current_actor_type()<>'CLIENT_CONTACT' OR d.shared_with_client_at IS NOT NULL))$q$, app.read_schema())
   INTO gueltig USING NEW.external_document_version_id, NEW.tenant_id, NEW.client_id, NEW.external_document_hash;
  IF NEW.kind<>'PROCEDURE' OR NOT gueltig THEN RAISE EXCEPTION 'invalid external Word version'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.external_document_version_id,NEW.external_document_hash) IS DISTINCT FROM (OLD.external_document_version_id,OLD.external_document_hash) THEN
  IF NEW.external_document_version_id IS NULL OR NEW.status<>'SUBMITTED' OR NEW.reviewed_by_staff IS NOT NULL OR NEW.review_note IS NOT NULL THEN RAISE EXCEPTION 'external Word requires fresh review'; END IF;
 END IF;
 RETURN NEW;
END $function$;
