-- PAYROLL-INTAKE-001 / DOC-UPLOAD-JOURNAL-001
-- Lohnanlagen und Prüfexporte liegen im Bucket `general`. Er ist nicht versioniert
-- (infra/scripts/init-storage.sh), S3 vergibt dort keine Objektversion. Bedingung,
-- Gastfunktion und Anwendung verlangten trotzdem eine: Kein Upload ließ sich
-- abschließen.
-- Die Identität steht fest: Schlüssel (einmaliger, bedingter PUT), Größe und
-- SHA-256; jeder Abruf prüft beide. Vergibt der Speicher eine Version, bleibt sie
-- gebunden; vor dem Abschluss und als leere Kennung ist keine zulässig.
-- Das CHECK wird nur gelockert; der bisherige Stand der Anwendung läuft weiter.
BEGIN;

ALTER TABLE public.payroll_attachment
  DROP CONSTRAINT payroll_attachment_check,
  ADD CONSTRAINT payroll_attachment_storage_version_check
    CHECK (storage_version_id IS NULL OR (status = 'COMPLETE' AND btrim(storage_version_id) <> ''));

CREATE OR REPLACE FUNCTION app.payroll_guest_upload_finish(p_session text, p_id uuid, p_version text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE pid UUID;
BEGIN
 pid:=app.payroll_guest_intake(p_session); IF pid IS NULL OR btrim(p_version)='' THEN RETURN false; END IF;
 UPDATE public.payroll_attachment SET storage_version_id=p_version,status='COMPLETE' WHERE id=p_id AND intake_id=pid AND audience='EMPLOYEE' AND status='PENDING';
 RETURN FOUND;
END $function$;

COMMIT;
