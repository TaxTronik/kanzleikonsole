CREATE OR REPLACE FUNCTION app.gwg_changed_master_data(p_before jsonb, p_after jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT COALESCE(array_agg(feld ORDER BY folge), '{}')
    FROM unnest(ARRAY['name', 'street', 'postalCode', 'city', 'countryIso'])
         WITH ORDINALITY AS eintrag(feld, folge)
   CROSS JOIN LATERAL (
     SELECT NULLIF(btrim(p_before ->> feld, leerraum), '') AS vorher,
            NULLIF(btrim(p_after ->> feld, leerraum), '') AS nachher
       FROM (VALUES (E'\t\n\u000b\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'))
            AS zeichen(leerraum)
   ) wert
   WHERE CASE feld WHEN 'countryIso' THEN upper(vorher) ELSE vorher END
         IS DISTINCT FROM CASE feld WHEN 'countryIso' THEN upper(nachher) ELSE nachher END
$function$;
