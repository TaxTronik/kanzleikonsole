CREATE OR REPLACE FUNCTION app.guard_mandate_immutable_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF TG_OP='UPDATE' AND app.gwg_vernichtung_loest_verweis(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'mandate history is immutable';
END $function$;
