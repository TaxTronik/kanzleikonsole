-- Gemeinsame Form für festgeschriebene Zeilen.
--
-- Die Schutzfunktionen zählten bisher die gesperrten Spalten auf. Was niemand eintrug,
-- blieb änderbar, ohne dass etwas auffiel (SP-02, SP-08, SP-09). Die folgenden
-- Migrationen nennen stattdessen, was nach der Festschreibung noch geändert werden darf.
--
-- Folge für spätere Migrationen: Eine neue Spalte ist auf festgeschriebenen Zeilen ohne
-- weiteres Zutun fest. ADD COLUMN ... DEFAULT löst keinen Trigger aus; ein UPDATE auf
-- solche Zeilen braucht DISABLE TRIGGER in derselben Transaktion.
BEGIN;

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
REVOKE ALL ON FUNCTION app.festschreibung_abweichungen(jsonb, jsonb, text[], text[]) FROM PUBLIC;
-- Trigger laufen mit den Rechten der Rolle, die schreibt.
GRANT EXECUTE ON FUNCTION app.festschreibung_abweichungen(jsonb, jsonb, text[], text[])
  TO taxtronik_app, taxtronik_owner;

COMMIT;
