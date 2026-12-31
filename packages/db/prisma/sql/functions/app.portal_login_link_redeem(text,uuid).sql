CREATE OR REPLACE FUNCTION app.portal_login_link_redeem(p_token_hash text, p_contact_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_link_id uuid;
  v_tenant_id uuid;
  v_contact_id uuid;
  v_email text;
BEGIN
  PERFORM app.assert_empty_context();
  SELECT link.id, link.tenant_id INTO v_link_id, v_tenant_id
    FROM public.magic_link link
   WHERE p_token_hash ~ '^[0-9a-f]{64}$'
     AND link.token_hash = p_token_hash
     AND link.consumed_at IS NULL
     AND link.expires_at > (statement_timestamp() AT TIME ZONE 'UTC')
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT auswahl.contact_id INTO v_contact_id
    FROM (
      SELECT profil.*, count(*) OVER () AS anzahl FROM app.login_link_profiles(v_link_id) profil
    ) auswahl
   WHERE auswahl.contact_id = p_contact_id
      OR (p_contact_id IS NULL AND auswahl.anzahl = 1);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- Erst mit der Sperre steht fest, dass der Zugang noch offen ist.
  PERFORM app.portal_access_lock(v_contact_id);
  SELECT profil.email INTO v_email
    FROM app.login_link_profiles(v_link_id) profil
   WHERE profil.contact_id = v_contact_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  UPDATE public.magic_link link
     SET consumed_at = (statement_timestamp() AT TIME ZONE 'UTC')
   WHERE link.id = v_link_id;
  UPDATE public.client_contact kontakt
     SET last_login_at = (statement_timestamp() AT TIME ZONE 'UTC'),
         updated_at = (statement_timestamp() AT TIME ZONE 'UTC')
   WHERE kontakt.id = v_contact_id;
  PERFORM app.audit_append(v_tenant_id, 'CLIENT_CONTACT', v_contact_id,
    'auth.magic_link.consume', 'client_contact', v_contact_id::text,
    p_after => jsonb_build_object('email', v_email));
  RETURN app.portal_session_issue(v_tenant_id, v_contact_id);
END;
$function$;
