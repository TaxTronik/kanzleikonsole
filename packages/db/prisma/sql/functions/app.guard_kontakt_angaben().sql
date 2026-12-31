CREATE OR REPLACE FUNCTION app.guard_kontakt_angaben()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  alt JSONB;
  neu JSONB;
  spalte TEXT;
  angabe TEXT;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT' OR NOT row_security_active(TG_RELID) THEN
    RETURN NEW;
  END IF;
  alt := to_jsonb(OLD);
  neu := to_jsonb(NEW);
  FOREACH spalte IN ARRAY TG_ARGV[0]::text[] || 'updated_at'::text LOOP
    angabe := neu ->> spalte;
    CONTINUE WHEN angabe IS NOT DISTINCT FROM alt ->> spalte
      OR (angabe IS NULL AND spalte = 'confirmed_at' AND alt ->> 'status' = 'RETURNED');
    -- Spalten ohne Zeitzone enthalten UTC.
    IF ((angabe || CASE WHEN angabe ~ '[+-][0-9:]+$' THEN '' ELSE 'Z' END)::timestamptz
        BETWEEN clock_timestamp() - interval '5 minutes'
            AND clock_timestamp() + interval '5 minutes') IS NOT TRUE THEN
      RAISE EXCEPTION 'Ein Kontakt setzt %.% nur auf die aktuelle Zeit.', TG_TABLE_NAME, spalte
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  FOREACH spalte IN ARRAY coalesce(TG_ARGV[1], '{}')::text[] LOOP
    angabe := neu ->> spalte;
    CONTINUE WHEN angabe IS NOT DISTINCT FROM alt ->> spalte;
    IF angabe IS DISTINCT FROM app.current_actor_id()::text THEN
      RAISE EXCEPTION 'Ein Kontakt nennt in %.% nur sich selbst.', TG_TABLE_NAME, spalte
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;
