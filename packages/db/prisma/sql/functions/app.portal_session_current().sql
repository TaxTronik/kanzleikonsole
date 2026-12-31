CREATE OR REPLACE FUNCTION app.portal_session_current()
 RETURNS TABLE(tenant_id uuid, contact_id uuid)
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER ROWS 1
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  RETURN QUERY
    SELECT sitzung.tenant_id, sitzung.contact_id
      FROM public.portal_session sitzung
     WHERE sitzung.secret_hash =
             sha256(convert_to(current_setting('app.portal_session', TRUE), 'UTF8'))
       AND sitzung.expires_at > statement_timestamp();
END;
$function$;
