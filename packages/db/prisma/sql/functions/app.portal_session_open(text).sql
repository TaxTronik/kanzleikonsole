CREATE OR REPLACE FUNCTION app.portal_session_open(p_secret text)
 RETURNS TABLE(tenant_id uuid, contact_id uuid, client_id uuid, email text, full_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER ROWS 1
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM set_config('app.portal_session', COALESCE(p_secret, ''), TRUE);
  RETURN QUERY
    SELECT kontakt.tenant_id, kontakt.id, mandant.id, kontakt.email::text, kontakt.full_name
      FROM app.portal_session_current() sitzung
      JOIN public.client_contact kontakt
        ON kontakt.id = sitzung.contact_id AND kontakt.tenant_id = sitzung.tenant_id
      LEFT JOIN public.client mandant
        ON mandant.id = kontakt.client_id
       AND mandant.tenant_id = kontakt.tenant_id
       AND kontakt.active
       AND mandant.allow_active
       AND mandant.mandate_ended_at IS NULL
       AND mandant.anonymized_at IS NULL;
END;
$function$;
