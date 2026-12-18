CREATE OR REPLACE FUNCTION app.guard_document_origin()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION 'document: Der Eingangsweg bleibt nach dem Anlegen unverändert.'
    USING ERRCODE = 'restrict_violation', DETAIL = 'document_origin_immutable';
END;
$function$;
