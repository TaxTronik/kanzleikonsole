-- RISK-CONFIDENTIAL-ANALYSIS-001 / ACCESS-TENANT-RLS-001
-- Beim Löschen eines Ordners wandert sein Inhalt in den übergeordneten Ordner. Die
-- Anwendung hängte dafür nur Dokumente um, die die löschende Person sehen darf.
-- Dokumente vertraulicher Subsumtionen, Lohnunterlagen und Mandatsartefakte verbirgt
-- der Zeilenschutz; der Fremdschlüssel (ON DELETE SET NULL) nahm ihnen danach den
-- Ordner, sie lagen auf der obersten Ebene.
--
-- Das Umhängen übernimmt jetzt die Datenbank, unabhängig von der Sichtbarkeit. Sie
-- meldet nicht, wie viele Dokumente sie bewegt hat. Wird der übergeordnete Ordner im
-- selben Vorgang mitgelöscht (Mandant, Kanzlei, Teilbaum), entfällt die Zuordnung wie
-- bisher. Der bisherige Stand der Anwendung läuft unverändert weiter.
--
-- Aufwand beim Deploy: legt eine Funktion und einen Trigger an, liest keine Zeilen.
BEGIN;

CREATE FUNCTION app.reparent_deleted_folder_documents()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  UPDATE public."document"
     SET "folder_id" = (SELECT f."id" FROM public."document_folder" f WHERE f."id" = OLD."parent_id"),
         "updated_at" = pg_catalog.now()
   WHERE "folder_id" = OLD."id";
  RETURN OLD;
END;
$function$;
REVOKE ALL ON FUNCTION app.reparent_deleted_folder_documents() FROM PUBLIC;

CREATE TRIGGER document_folder_reparent_documents
  BEFORE DELETE ON public.document_folder
  FOR EACH ROW EXECUTE FUNCTION app.reparent_deleted_folder_documents();

COMMIT;
