CREATE OR REPLACE FUNCTION app.login_page_settings(p_slug text)
 RETURNS TABLE(tenant_name text, branding jsonb, legal jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  -- Prüft auch den leeren Kontext.
  v_tenant_id uuid := app.tenant_id_for_slug(p_slug);
BEGIN
  RETURN QUERY
    SELECT kanzlei.name,
           (SELECT einstellung.value FROM public.tenant_setting einstellung
             WHERE einstellung.tenant_id = kanzlei.id AND einstellung.key = 'branding'),
           (SELECT einstellung.value FROM public.tenant_setting einstellung
             WHERE einstellung.tenant_id = kanzlei.id AND einstellung.key = 'legal')
      FROM public.tenant kanzlei
     WHERE kanzlei.id = v_tenant_id;
END;
$function$;
