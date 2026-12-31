CREATE OR REPLACE FUNCTION app.staff_webauthn_login_lookup(p_credential_id text)
 RETURNS TABLE(tenant_id uuid, staff_user_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN QUERY
    SELECT schluessel.tenant_id, schluessel.staff_user_id
      FROM public.staff_webauthn_credential schluessel
     WHERE schluessel.credential_id = p_credential_id;
END;
$function$;
