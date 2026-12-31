CREATE OR REPLACE FUNCTION app.gwg_guest_privacy_revision(p_source jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT encode(sha256(convert_to(p_source::text, 'UTF8')), 'hex')
$function$;
