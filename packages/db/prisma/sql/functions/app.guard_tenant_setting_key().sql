CREATE OR REPLACE FUNCTION app.guard_tenant_setting_key()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION 'Eine Einstellung behält Kanzlei und Schlüssel.'
    USING ERRCODE = '42501', DETAIL = 'tenant_setting_key_guard';
END;
$function$;
