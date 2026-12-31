CREATE OR REPLACE FUNCTION app.portal_login_link_profiles(p_token_hash text)
 RETURNS TABLE(contact_id uuid, contact_name text, client_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN QUERY
    SELECT profil.contact_id, profil.contact_name, profil.client_name
      FROM public.magic_link link
      CROSS JOIN LATERAL app.login_link_profiles(link.id) profil
     WHERE p_token_hash ~ '^[0-9a-f]{64}$'
       AND link.token_hash = p_token_hash
       AND link.consumed_at IS NULL
       AND link.expires_at > (statement_timestamp() AT TIME ZONE 'UTC');
END;
$function$;
