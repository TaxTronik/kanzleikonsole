CREATE OR REPLACE FUNCTION app.gwg_viewports(p_views jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN jsonb_typeof(p_views) = 'array' AND jsonb_array_length(p_views) BETWEEN 1 AND 2
      THEN (SELECT CASE WHEN bool_and(app.gwg_viewport(ansicht) IS NOT NULL)
                        THEN jsonb_agg(app.gwg_viewport(ansicht) ORDER BY folge)
                        ELSE '[]'::jsonb END
              FROM jsonb_array_elements(p_views) WITH ORDINALITY AS eintrag(ansicht, folge))
    ELSE '[]'::jsonb
  END
$function$;
