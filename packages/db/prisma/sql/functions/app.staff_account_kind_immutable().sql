CREATE OR REPLACE FUNCTION app.staff_account_kind_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.account_kind IS DISTINCT FROM OLD.account_kind THEN
    RAISE EXCEPTION 'staff account kind is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$function$;
