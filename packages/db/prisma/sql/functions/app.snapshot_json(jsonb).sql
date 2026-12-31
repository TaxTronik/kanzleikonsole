CREATE OR REPLACE FUNCTION app.snapshot_json(p_value jsonb)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_zahl NUMERIC;
BEGIN
  CASE jsonb_typeof(p_value)
    WHEN 'object' THEN
      RETURN '{' || COALESCE((
        SELECT string_agg(to_json(feld.key)::text || ':' || app.snapshot_json(feld.value), ','
                          ORDER BY feld.key COLLATE pg_catalog."und-x-icu")
          FROM jsonb_each(p_value) feld), '') || '}';
    WHEN 'array' THEN
      RETURN '[' || COALESCE((
        SELECT string_agg(app.snapshot_json(eintrag.value), ',' ORDER BY eintrag.ordinality)
          FROM jsonb_array_elements(p_value) WITH ORDINALITY eintrag), '') || ']';
    WHEN 'number' THEN
      v_zahl := p_value::numeric;
      IF v_zahl = 0 OR (abs(v_zahl) >= 0.000001 AND abs(v_zahl) < 1e21) THEN
        RETURN trim_scale(v_zahl)::text;
      END IF;
      RETURN regexp_replace(v_zahl::float8::text, 'e([+-])0+(\d)', 'e\1\2');
    ELSE
      RETURN COALESCE(p_value, 'null'::jsonb)::text;
  END CASE;
END;
$function$;
