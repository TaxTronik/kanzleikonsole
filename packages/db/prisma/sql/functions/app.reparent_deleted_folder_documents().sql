CREATE OR REPLACE FUNCTION app.reparent_deleted_folder_documents()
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
