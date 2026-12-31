CREATE OR REPLACE FUNCTION app.gwg_is_personal_identity(p_type public.gwg_id_document_type)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_type IN ('PERSONALAUSWEIS', 'REISEPASS')
$function$;
