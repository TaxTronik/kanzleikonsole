CREATE OR REPLACE FUNCTION app.gwg_guest_conflict(p_code text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'GW001', MESSAGE = p_code;
END;
$function$;
