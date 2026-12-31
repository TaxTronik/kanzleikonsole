CREATE OR REPLACE FUNCTION app.festschreibung_abweichungen(alt jsonb, neu jsonb, erlaubt text[], nachtragbar text[] DEFAULT '{}'::text[])
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- Spalten, die sich zwischen OLD und NEW ändern, ohne erlaubt zu sein; nachtragbare
  -- dürfen einmal von leer auf einen Wert wechseln. Die Funktion wirft nicht selbst:
  -- Meldung und SQLSTATE gehören in den Trigger.
  alt := alt - COALESCE(erlaubt, '{}');
  neu := neu - COALESCE(erlaubt, '{}');
  IF alt = neu THEN
    RETURN '{}';
  END IF;
  RETURN ARRAY(
    SELECT spalte
      FROM jsonb_each(alt) AS a(spalte, wert)
      FULL JOIN jsonb_each(neu) AS n(spalte, wert) USING (spalte)
     WHERE a.wert IS DISTINCT FROM n.wert
       AND NOT (a.wert IS NOT DISTINCT FROM 'null'::jsonb
                AND COALESCE(spalte = ANY (nachtragbar), FALSE))
     ORDER BY spalte
  );
END;
$function$;
