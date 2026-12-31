CREATE OR REPLACE FUNCTION app.installation_tenant_slug()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN (
    SELECT kanzlei.slug FROM public.tenant kanzlei
     ORDER BY kanzlei.created_at, kanzlei.id
     LIMIT 1);
END;
$function$;
