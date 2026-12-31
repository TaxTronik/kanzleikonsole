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
