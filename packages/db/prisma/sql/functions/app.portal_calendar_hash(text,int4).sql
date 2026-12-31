CREATE OR REPLACE FUNCTION app.portal_calendar_hash(p_token text, p_version integer)
 RETURNS bytea
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT sha256(convert_to(p_version::text || ':' || p_token, 'UTF8'))
$function$;
