CREATE OR REPLACE FUNCTION app.fibu_auditor_clients(p_client_ids uuid[])
 RETURNS TABLE(client_id uuid, client_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT client.id, client.name::text
    FROM public.client client
   WHERE client.tenant_id = app.fibu_auditor_tenant()
     AND client.id = ANY (p_client_ids)
     AND client.anonymized_at IS NULL
$function$;
