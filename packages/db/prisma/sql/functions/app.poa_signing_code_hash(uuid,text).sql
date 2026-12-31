CREATE OR REPLACE FUNCTION app.poa_signing_code_hash(p_request_id uuid, p_code_hash text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT encode(sha256(convert_to(anforderung.code_salt::text || ':' || p_code_hash, 'UTF8')), 'hex')
    FROM public.poa_signing_code anforderung
   WHERE anforderung.id = p_request_id
$function$;
