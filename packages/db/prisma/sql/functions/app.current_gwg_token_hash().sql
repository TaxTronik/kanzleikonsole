CREATE OR REPLACE FUNCTION app.current_gwg_token_hash()
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN wert ~ '^[a-f0-9]{64}$' THEN wert END
    FROM (SELECT current_setting('app.current_gwg_token_hash', TRUE)) AS token(wert)
$function$;
