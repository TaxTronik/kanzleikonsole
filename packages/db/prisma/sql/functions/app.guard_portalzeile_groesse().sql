CREATE OR REPLACE FUNCTION app.guard_portalzeile_groesse()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF octet_length(NEW::text) > COALESCE(TG_ARGV[0]::integer, 1048576) THEN
    RAISE EXCEPTION 'Die Angaben sind zu umfangreich (%)', TG_TABLE_NAME
      USING ERRCODE = 'program_limit_exceeded';
  END IF;
  RETURN NEW;
END;
$function$;
