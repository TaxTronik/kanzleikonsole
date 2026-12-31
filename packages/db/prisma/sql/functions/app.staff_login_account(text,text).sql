CREATE OR REPLACE FUNCTION app.staff_login_account(p_slug text, p_email text)
 RETURNS TABLE(id uuid, tenant_id uuid, email text, password_hash text, active boolean, locked_until timestamp without time zone, hardware_only_enabled_at timestamp without time zone, auth_revision integer)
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
    SELECT konto.id, konto.tenant_id, konto.email::text, konto.password_hash, konto.active,
           konto.locked_until, konto.hardware_only_enabled_at, konto.auth_revision
      FROM public.staff_user konto
     WHERE konto.tenant_id = v_tenant_id
       AND konto.email OPERATOR(public.=) p_email::public.citext;
END;
$function$;
