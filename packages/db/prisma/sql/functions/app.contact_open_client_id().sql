CREATE OR REPLACE FUNCTION app.contact_open_client_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT client.id
    FROM public.client client
   WHERE client.id = (SELECT app.contact_client_id())
     AND client.tenant_id = app.current_tenant_id()
     AND client.allow_active
     AND client.mandate_ended_at IS NULL
     AND client.anonymized_at IS NULL
$function$;
