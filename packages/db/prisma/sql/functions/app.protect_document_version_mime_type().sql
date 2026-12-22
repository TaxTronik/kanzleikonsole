CREATE OR REPLACE FUNCTION app.protect_document_version_mime_type()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  IF NEW.mime_type IS NOT DISTINCT FROM OLD.mime_type THEN
    RETURN NEW;
  END IF;
  IF OLD.mime_type IS NOT NULL THEN
    RAISE EXCEPTION 'Der Dateityp einer Dokumentversion ist unveraenderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF app.current_actor_type() IS DISTINCT FROM 'SYSTEM' THEN
    RAISE EXCEPTION 'Den Dateityp einer Bestandsversion ergaenzt nur der Systemnachtrag.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;
