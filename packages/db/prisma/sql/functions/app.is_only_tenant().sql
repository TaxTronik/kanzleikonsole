CREATE OR REPLACE FUNCTION app.is_only_tenant()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT app.client_scope() IS NOT DISTINCT FROM 'ALL'
     AND EXISTS (SELECT 1 FROM public.tenant kanzlei WHERE kanzlei.id = app.current_tenant_id())
     AND NOT EXISTS (SELECT 1 FROM public.tenant kanzlei WHERE kanzlei.id <> app.current_tenant_id())
$function$;
