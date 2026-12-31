CREATE OR REPLACE FUNCTION app.read_schema()
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE current_user WHEN 'taxtronik_portal' THEN 'portal' ELSE 'public' END;
$function$;
