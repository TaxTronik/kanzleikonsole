CREATE OR REPLACE FUNCTION app.gwg_identity_sides(p_rows public.gwg_id_document[])
 RETURNS TABLE(front_id uuid, back_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH zeile AS (
    SELECT nachweis.id,
           app.gwg_viewports(nachweis.viewports) AS ansichten,
           lower(nachweis.notes COLLATE pg_catalog."und-x-icu") AS vermerk
      FROM unnest(p_rows) nachweis
  ), benannt AS (
    SELECT COALESCE(
             (SELECT id FROM zeile WHERE ansichten @> '[{"side": "front"}]' ORDER BY id LIMIT 1),
             (SELECT id FROM zeile WHERE vermerk LIKE '%vorder%' ORDER BY id LIMIT 1)) AS vorn,
           COALESCE(
             (SELECT id FROM zeile WHERE ansichten @> '[{"side": "back"}]' ORDER BY id LIMIT 1),
             (SELECT id FROM zeile WHERE vermerk LIKE '%rück%' ORDER BY id LIMIT 1)) AS hinten
  ), mit_vorn AS (
    SELECT COALESCE(vorn, (SELECT id FROM zeile WHERE id IS DISTINCT FROM hinten
                            ORDER BY id LIMIT 1)) AS vorn,
           hinten
      FROM benannt
  )
  SELECT vorn, COALESCE(hinten, (SELECT id FROM zeile WHERE id IS DISTINCT FROM vorn
                                  ORDER BY id LIMIT 1))
    FROM mit_vorn
$function$;
