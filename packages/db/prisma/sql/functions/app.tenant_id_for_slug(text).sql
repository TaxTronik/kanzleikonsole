CREATE OR REPLACE FUNCTION app.tenant_id_for_slug(p_slug text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN (SELECT kanzlei.id FROM public.tenant kanzlei WHERE kanzlei.slug = p_slug);
END;
$function$;
