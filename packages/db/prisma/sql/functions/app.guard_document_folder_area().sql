CREATE OR REPLACE FUNCTION app.guard_document_folder_area()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.tenant_id, NEW.client_id) IS DISTINCT FROM (OLD.tenant_id, OLD.client_id) THEN
    RAISE EXCEPTION 'document_folder: Ein Ordner wechselt seinen Bereich nicht'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Die Meldung unterscheidet nicht, ob der übergeordnete Ordner fehlt oder zu einem
  -- anderen Bereich gehört; sonst verriete sie verborgene Ordner.
  IF NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.document_folder parent
     WHERE parent.id = NEW.parent_id
       AND parent.tenant_id = NEW.tenant_id
       AND parent.client_id IS NOT DISTINCT FROM NEW.client_id
  ) THEN
    RAISE EXCEPTION 'document_folder: kein übergeordneter Ordner in diesem Bereich'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;
