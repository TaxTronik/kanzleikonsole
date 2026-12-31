CREATE OR REPLACE FUNCTION app.poa_signing_code_status(p_token_hash text, p_request_id uuid)
 RETURNS public.poa_signing_code_status
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT anforderung.status
    FROM public.poa_signing_code anforderung
   WHERE anforderung.id = p_request_id
     AND anforderung.token_hash = p_token_hash
$function$;
