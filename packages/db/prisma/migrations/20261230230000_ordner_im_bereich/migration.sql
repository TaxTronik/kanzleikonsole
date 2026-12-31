-- ACCESS-TENANT-RLS-001: Ein Unterordner liegt im Bereich seines übergeordneten Ordners.
--
-- Bereich ist ein Mandant oder die Kanzlei (client_id IS NULL). Die Anwendung legt es so
-- an; die Datenbank hat es bisher nicht verlangt. Ein Unterordner eines anderen Mandanten
-- wäre für eine Person ohne Zugriff unsichtbar: Löscht sie den Ordner darüber, hängt die
-- Anwendung ihn nicht um, und der Fremdschlüssel löscht ihn mit (ON DELETE CASCADE).
--
-- Bestand: Ein solcher Unterordner liegt danach samt Inhalt oben in seinem eigenen Bereich.
-- Gibt es den Namen dort schon, bekommt er den Anfang seiner Kennung als Zusatz
-- (document_folder_level_name_uniq).
BEGIN;

SET LOCAL row_security = off;

UPDATE public.document_folder child
   SET parent_id = NULL,
       name = child.name || CASE WHEN EXISTS (
         SELECT 1 FROM public.document_folder other
          WHERE other.tenant_id = child.tenant_id
            AND other.client_id IS NOT DISTINCT FROM child.client_id
            AND lower(other.name) = lower(child.name)
            AND other.id <> child.id
       ) THEN ' (' || left(child.id::text, 8) || ')' ELSE '' END,
       updated_at = now()
  FROM public.document_folder parent
 WHERE parent.id = child.parent_id
   AND (parent.tenant_id, parent.client_id) IS DISTINCT FROM (child.tenant_id, child.client_id);

CREATE FUNCTION app.guard_document_folder_area()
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
REVOKE ALL ON FUNCTION app.guard_document_folder_area() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_document_folder_area() TO taxtronik_app, taxtronik_owner;

CREATE TRIGGER document_folder_area_guard
  BEFORE INSERT OR UPDATE OF tenant_id, client_id, parent_id ON public.document_folder
  FOR EACH ROW EXECUTE FUNCTION app.guard_document_folder_area();

COMMIT;
