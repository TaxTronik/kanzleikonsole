CREATE OR REPLACE FUNCTION app.poa_signing_lock(p_token_hash text)
 RETURNS SETOF public.power_of_attorney
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1
     FROM public.power_of_attorney vollmacht
    WHERE vollmacht.signing_token_hash = p_token_hash
      AND vollmacht.status = 'SENT'
      FOR UPDATE;
  RETURN QUERY SELECT * FROM app.poa_signing_current(p_token_hash);
END;
$function$;
