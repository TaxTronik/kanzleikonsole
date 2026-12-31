CREATE OR REPLACE FUNCTION app.portal_eigener_mandant(p_auch_beendet boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_client_id UUID;
BEGIN
  SELECT kontakt.client_id INTO v_client_id
    FROM public.client_contact kontakt
    JOIN public.client mandant
      ON mandant.id = kontakt.client_id AND mandant.tenant_id = kontakt.tenant_id
   WHERE app.current_actor_type() = 'CLIENT_CONTACT'
     AND kontakt.id = app.current_actor_id()
     AND kontakt.tenant_id = app.current_tenant_id()
     AND (p_auch_beendet OR (
       kontakt.active
       AND mandant.allow_active
       AND mandant.anonymized_at IS NULL
       AND mandant.mandate_ended_at IS NULL
     ));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kein aktiver Portalkontakt im Kontext'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN v_client_id;
END;
$function$;
