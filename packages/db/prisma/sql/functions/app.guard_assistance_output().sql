CREATE OR REPLACE FUNCTION app.guard_assistance_output()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
DECLARE c RECORD; r RECORD; klasse TEXT; gueltig BOOLEAN;
BEGIN
 EXECUTE format('SELECT * FROM %I.client_assistance_revision WHERE id=$1', app.read_schema()) INTO r USING NEW.revision_id;
 EXECUTE format('SELECT * FROM %I.client_assistance_case WHERE id=$1', app.read_schema()) INTO c USING r.case_id;
 IF c.id IS NULL OR NEW.snapshot_hash IS DISTINCT FROM r.snapshot_hash OR r.snapshot_hash='' THEN RAISE EXCEPTION 'invalid output snapshot'; END IF;
 IF TG_OP='INSERT' AND (NEW.created_by IS DISTINCT FROM app.current_actor_id() OR NEW.actor_type IS DISTINCT FROM app.current_actor_type()) THEN RAISE EXCEPTION 'invalid output actor'; END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.revision_id,NEW.format,NEW.generator_version,NEW.snapshot_hash,NEW.manifest,NEW.created_by,NEW.actor_type,NEW.created_at) IS DISTINCT FROM (OLD.revision_id,OLD.format,OLD.generator_version,OLD.snapshot_hash,OLD.manifest,OLD.created_by,OLD.actor_type,OLD.created_at) THEN RAISE EXCEPTION 'immutable output identity'; END IF;
  IF OLD.status='READY' OR (OLD.status='PENDING' AND (NEW.document_version_id,NEW.output_hash) IS DISTINCT FROM (OLD.document_version_id,OLD.output_hash)) OR NOT ((OLD.status='RESERVED' AND NEW.status='PENDING') OR (OLD.status='PENDING' AND NEW.status='READY')) THEN RAISE EXCEPTION 'invalid output transition'; END IF;
 END IF;
 IF NEW.document_version_id IS NOT NULL THEN
  -- DOC-RETENTION-CLASS-001: Nach der Klasse setzt der Worker das Ende der Aufbewahrung. Sie folgt
  -- der Art des Vorgangs, nicht der Angabe beim Anlegen des Dokuments; geprüft wird beim Binden.
  IF TG_OP='INSERT' OR OLD.document_version_id IS NULL THEN
   klasse := CASE c.kind WHEN 'PROCEDURE' THEN 'GOBD_TAX' ELSE 'GOBD_INVOICE' END;
  END IF;
  EXECUTE format($q$SELECT EXISTS(
    SELECT 1 FROM %1$I.document_version v JOIN %1$I.document d ON d.id=v.document_id
     WHERE v.id=$1 AND d.tenant_id=$2 AND d.client_id=$3 AND encode(v.sha256,'hex')=$4
       AND ($5<>'READY' OR (v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL))
       AND ($6 IS NULL OR d.classification::text=$6))$q$, app.read_schema())
   INTO gueltig USING NEW.document_version_id, c.tenant_id, c.client_id, NEW.output_hash, NEW.status, klasse;
  IF NOT gueltig THEN RAISE EXCEPTION 'invalid output document'; END IF;
 END IF;
 RETURN NEW;
END $function$;
