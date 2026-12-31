CREATE OR REPLACE FUNCTION app.staff_bcrypt_in_use()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN EXISTS (
    SELECT 1 FROM public.staff_user konto
     WHERE konto.active
       AND konto.hardware_only_enabled_at IS NULL
       AND starts_with(konto.password_hash, '$2'));
END;
$function$;
