CREATE OR REPLACE FUNCTION app.portal_lock_client()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1 FROM public.client mandant
    WHERE mandant.id = app.portal_eigener_mandant() FOR UPDATE;
END;
$function$;
