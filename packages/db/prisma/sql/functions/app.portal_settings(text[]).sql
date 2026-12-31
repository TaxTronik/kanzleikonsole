CREATE OR REPLACE FUNCTION app.portal_settings(p_keys text[])
 RETURNS TABLE(key text, value jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.portal_eigener_mandant(TRUE);
  IF NOT p_keys <@ ARRAY['branding', 'modules', 'portal.features'] THEN
    RAISE EXCEPTION 'Einstellung ist im Portal nicht lesbar'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT einstellung.key, einstellung.value
      FROM public.tenant_setting einstellung
     WHERE einstellung.tenant_id = app.current_tenant_id()
       AND einstellung.key = ANY (p_keys);
END;
$function$;
