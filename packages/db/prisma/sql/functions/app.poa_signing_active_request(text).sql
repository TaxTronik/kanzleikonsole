CREATE OR REPLACE FUNCTION app.poa_signing_active_request(p_token_hash text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT anforderung.id
    FROM public.poa_signing_code anforderung
   WHERE anforderung.token_hash = p_token_hash AND anforderung.issued_at IS NOT NULL
   ORDER BY anforderung.issued_at DESC
   LIMIT 1
$function$;
