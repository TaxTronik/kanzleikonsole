CREATE OR REPLACE FUNCTION app.contact_inbox_client_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT app.contact_open_client_id()
   WHERE EXISTS (
     SELECT 1 FROM public.tenant_setting setting
      WHERE setting.tenant_id = app.current_tenant_id()
        AND setting.key = 'portal.features'
        AND setting.value ->> 'clientInbox' = 'true'
   )
$function$;
