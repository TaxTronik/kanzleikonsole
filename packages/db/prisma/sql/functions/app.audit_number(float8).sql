CREATE OR REPLACE FUNCTION app.audit_number(p_value double precision)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET extra_float_digits TO '1'
AS $function$
DECLARE
  v_wert numeric := abs(p_value::text::numeric);
  v_kurz numeric := v_wert;
  v_naechste numeric;
  v_ziffern text;
BEGIN
  IF abs(p_value) < 9007199254740992 THEN
    IF p_value <> 0 AND abs(p_value) < 1e-6 THEN
      RETURN regexp_replace(p_value::text, 'e-0', 'e-');
    END IF;
    RETURN trim_scale(p_value::text::numeric)::text;
  END IF;
  -- Ab 2^53 kann die kürzeste Schreibweise genau zwischen zwei Werten liegen (1e23). PostgreSQL
  -- schreibt dann eine Ziffer mehr, JavaScript nimmt sie.
  FOR stelle IN 1..38 LOOP
    CONTINUE WHEN v_kurz % ('1e' || stelle)::numeric = 0;
    SELECT kandidat INTO v_naechste
      FROM (VALUES (trunc(v_wert, -stelle)),
                   (trunc(v_wert, -stelle) + ('1e' || stelle)::numeric)) w(kandidat)
     WHERE kandidat::double precision = abs(p_value)
     ORDER BY abs(kandidat - v_wert)
     LIMIT 1;
    EXIT WHEN NOT FOUND;
    v_kurz := v_naechste;
  END LOOP;
  v_ziffern := v_kurz::text;
  IF abs(p_value) >= 1e21 THEN
    v_ziffern := regexp_replace(
      left(v_ziffern, 1) || '.' || rtrim(substr(v_ziffern, 2), '0') || 'e+' || length(v_ziffern) - 1,
      '\.e', 'e');
  END IF;
  RETURN CASE WHEN p_value < 0 THEN '-' ELSE '' END || v_ziffern;
END;
$function$;
