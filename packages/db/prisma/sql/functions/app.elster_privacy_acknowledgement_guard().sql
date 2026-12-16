CREATE OR REPLACE FUNCTION app.elster_privacy_acknowledgement_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW."acknowledged_at" := clock_timestamp();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ELSTER privacy acknowledgements are immutable' USING ERRCODE = '55000';
END;
$function$;
