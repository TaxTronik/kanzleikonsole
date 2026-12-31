CREATE OR REPLACE FUNCTION app.audit_key_order(p_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT COALESCE(string_agg(
           CASE WHEN ascii(zeichen) < 65536 THEN lpad(to_hex(ascii(zeichen)), 4, '0')
                ELSE to_hex(55296 + ((ascii(zeichen) - 65536) >> 10))
                  || to_hex(56320 + ((ascii(zeichen) - 65536) & 1023)) END,
           '' ORDER BY nummer), '')
    FROM string_to_table(p_key, NULL) WITH ORDINALITY AS t(zeichen, nummer)
$function$;
