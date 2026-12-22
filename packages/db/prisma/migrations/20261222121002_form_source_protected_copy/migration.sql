-- Fachkatalog: DOC-VERSION-IMMUTABILITY-001, YEAR-END-CAMPAIGN-001
-- Höherstufung sichert auch Dateien abgegebener Formularstände.
--
-- Eine Höherstufung legt jede bisher ungeschützte Dokumentversion als Kopie
-- derselben Bytes unter Object-Lock ab und hängt die Version auf diese Kopie um.
-- Der Schutz abgegebener Formularstände (guard_form_revision_source_identity)
-- wies das für jede Version ab, die ein Formularstand bindet: Die Höherstufung
-- scheiterte, sobald eine solche Version ungeschützt war.
--
-- Zulässig ist jetzt genau dieser eine Übergang: ungeschützt zu geschützt, mit
-- unverändertem SHA-256 und unveränderter Größe und mit nachgewiesener
-- Objektversion. Der Formularstand bindet die Version über ID und SHA-256; beide
-- bleiben gleich. Jede andere Änderung der Quelle bleibt gesperrt, danach auch
-- durch protect_immutable_document_version.
--
-- Aufwand beim Deploy: ersetzt nur die Triggerfunktion.
BEGIN;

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
    -- Hoeherstufung: dieselben Bytes als geschuetzte Kopie mit eigener Objektversion.
    AND NOT (NOT OLD.immutable AND NEW.immutable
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

COMMIT;
