CREATE OR REPLACE FUNCTION app.audit_canonical_json(p_value jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_utf16 boolean;
BEGIN
  CASE jsonb_typeof(p_value)
    WHEN 'object' THEN
      -- Nur Zeichen ab U+E000 sortieren in UTF-16 anders als nach Codepunkt.
      v_utf16 := EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) schluessel
                          WHERE schluessel ~ '[\uE000-\U0010FFFF]');
      RETURN '{' || COALESCE((
        SELECT string_agg(
                 to_json(feld.key)::text || ':' ||
                 CASE WHEN jsonb_typeof(feld.value) IN ('object', 'array', 'number')
                      THEN app.audit_canonical_json(feld.value) ELSE feld.value::text END,
                 ',' ORDER BY CASE WHEN index.wert < 4294967295 THEN index.wert END NULLS LAST,
                              CASE WHEN v_utf16 THEN app.audit_key_order(feld.key) ELSE feld.key END
                                COLLATE pg_catalog."C")
          FROM jsonb_each(p_value) feld
         CROSS JOIN LATERAL (
           SELECT CASE WHEN feld.key ~ '^(0|[1-9][0-9]{0,9})$' THEN feld.key::bigint END AS wert
         ) index), '') || '}';
    WHEN 'array' THEN
      RETURN '[' || COALESCE((
        SELECT string_agg(
                 CASE WHEN jsonb_typeof(eintrag.value) IN ('object', 'array', 'number')
                      THEN app.audit_canonical_json(eintrag.value) ELSE eintrag.value::text END,
                 ',' ORDER BY eintrag.ordinality)
          FROM jsonb_array_elements(p_value) WITH ORDINALITY eintrag), '') || ']';
    WHEN 'number' THEN
      RETURN app.audit_number(p_value::double precision);
    ELSE
      RETURN COALESCE(p_value, 'null'::jsonb)::text;
  END CASE;
END;
$function$;
