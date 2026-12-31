CREATE OR REPLACE FUNCTION app.portal_login_link_request(p_slug text, p_email text, p_return_to text, p_without_ip boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  -- Prüft auch den leeren Kontext.
  v_tenant_id uuid := app.tenant_id_for_slug(p_slug);
BEGIN
  IF v_tenant_id IS NULL OR p_email IS NULL THEN
    RETURN;
  END IF;
  PERFORM app.login_link_request_open(
    v_tenant_id, p_email::public.citext, NULL, p_return_to, COALESCE(p_without_ip, TRUE)
  );
END;
$function$;
