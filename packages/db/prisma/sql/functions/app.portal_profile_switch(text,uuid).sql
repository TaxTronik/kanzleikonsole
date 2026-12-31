CREATE OR REPLACE FUNCTION app.portal_profile_switch(p_secret text, p_contact_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_kontakt uuid := app.current_actor_id();
  v_client_id uuid;
BEGIN
  -- Vor der Suche: Nur ein Kontakt darf fragen, sonst antwortete die Funktion zu einer
  -- bekannten Kennung anders als zu einer unbekannten.
  PERFORM app.portal_eigener_mandant();
  IF NOT EXISTS (SELECT 1 FROM app.portal_profiles() profil WHERE profil.contact_id = p_contact_id) THEN
    RETURN FALSE;
  END IF;
  -- Erst mit der Sperre steht fest, dass der Zugang noch offen ist.
  PERFORM app.portal_access_lock(p_contact_id);
  SELECT profil.client_id INTO v_client_id
    FROM app.portal_profiles() profil
   WHERE profil.contact_id = p_contact_id;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  UPDATE public.portal_session sitzung
     SET contact_id = p_contact_id
   WHERE sitzung.secret_hash = sha256(convert_to(p_secret, 'UTF8'))
     AND sitzung.contact_id = v_kontakt
     AND sitzung.expires_at > statement_timestamp();
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  UPDATE public.client_contact ziel
     SET last_login_at = (statement_timestamp() AT TIME ZONE 'UTC'),
         updated_at = (statement_timestamp() AT TIME ZONE 'UTC')
   WHERE ziel.id = p_contact_id;
  PERFORM app.audit_append(app.current_tenant_id(), 'CLIENT_CONTACT', v_kontakt,
    'auth.portal.profile.switch', 'client_contact', p_contact_id::text,
    p_after => jsonb_build_object('fromContactId', v_kontakt, 'clientId', v_client_id));
  RETURN TRUE;
END;
$function$;
