CREATE OR REPLACE FUNCTION app.guard_kontakt_spalten()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  verboten TEXT[];
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT' OR NOT row_security_active(TG_RELID) THEN
    RETURN NEW;
  END IF;
  verboten := app.festschreibung_abweichungen(
    to_jsonb(OLD), to_jsonb(NEW), TG_ARGV::text[] || 'updated_at'::text);
  IF verboten <> '{}' THEN
    RAISE EXCEPTION 'Ein Kontakt ändert in % nicht: %', TG_TABLE_NAME, array_to_string(verboten, ', ')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$function$;
