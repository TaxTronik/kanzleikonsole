CREATE OR REPLACE FUNCTION app.gwg_viewport(p_view jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_x DOUBLE PRECISION;
  v_y DOUBLE PRECISION;
  v_breite DOUBLE PRECISION;
  v_hoehe DOUBLE PRECISION;
  v_seite NUMERIC;
BEGIN
  IF jsonb_typeof(p_view) IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM unnest(ARRAY['page', 'x', 'y', 'width', 'height', 'rotation']) feld
          WHERE jsonb_typeof(p_view -> feld) = 'number') <> 6
     OR COALESCE(p_view ->> 'side', '') NOT IN ('front', 'back')
     OR app.canonical_uuid_or_null(p_view ->> 'versionId') IS NULL THEN
    RETURN NULL;
  END IF;
  v_x := (p_view -> 'x')::double precision;
  v_y := (p_view -> 'y')::double precision;
  v_breite := (p_view -> 'width')::double precision;
  v_hoehe := (p_view -> 'height')::double precision;
  v_seite := (p_view -> 'page')::numeric;
  IF v_seite <> trunc(v_seite) OR v_seite NOT BETWEEN 1 AND 100
     OR v_x NOT BETWEEN 0 AND 1 OR v_y NOT BETWEEN 0 AND 1
     OR v_breite <= 0 OR v_breite > 1 OR v_hoehe <= 0 OR v_hoehe > 1
     OR v_x + v_breite > 1.000001 OR v_y + v_hoehe > 1.000001
     OR (p_view -> 'rotation')::numeric NOT IN (0, 90, 180, 270) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'side', p_view -> 'side', 'versionId', p_view -> 'versionId', 'page', p_view -> 'page',
    'x', p_view -> 'x', 'y', p_view -> 'y', 'width', p_view -> 'width',
    'height', p_view -> 'height', 'rotation', p_view -> 'rotation');
END;
$function$;
