CREATE OR REPLACE FUNCTION app.guard_sichtbare_verweise()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  neu jsonb;
  alt jsonb;
  verweis uuid;
BEGIN
  -- Funktionen mit Eigentümerrecht prüfen selbst; Systemprozesse sehen die ganze Kanzlei.
  IF app.current_actor_type() NOT IN ('STAFF', 'CLIENT_CONTACT')
     OR NOT row_security_active(TG_RELID) THEN
    RETURN NEW;
  END IF;
  neu := to_jsonb(NEW);
  IF TG_OP = 'UPDATE' THEN
    alt := to_jsonb(OLD);
  END IF;
  FOR i IN 0 .. TG_NARGS - 1 BY 2 LOOP
    verweis := neu ->> TG_ARGV[i];
    CONTINUE WHEN verweis IS NULL
      OR verweis = (alt ->> TG_ARGV[i])::uuid
      OR (TG_ARGV[i + 1] = TG_TABLE_NAME AND verweis = (neu ->> 'id')::uuid);
    IF NOT app.verweis_sichtbar(TG_ARGV[i + 1], verweis) THEN
      RAISE EXCEPTION 'Verweis %.% nicht vorhanden oder ohne Zugriff.', TG_TABLE_NAME, TG_ARGV[i]
        USING ERRCODE = 'foreign_key_violation', TABLE = TG_TABLE_NAME, COLUMN = TG_ARGV[i];
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;
