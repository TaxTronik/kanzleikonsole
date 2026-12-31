CREATE OR REPLACE FUNCTION app.contact_open_client_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid;
  kontakt uuid;
BEGIN
  IF session_user = 'taxtronik_portal' THEN
    SELECT sitzung.tenant_id, sitzung.contact_id INTO kanzlei, kontakt
      FROM app.portal_session_current() sitzung;
  ELSIF app.current_actor_type() = 'CLIENT_CONTACT' THEN
    kanzlei := nullif(current_setting('app.current_tenant_id', TRUE), '')::uuid;
    kontakt := nullif(current_setting('app.current_actor_id', TRUE), '')::uuid;
  END IF;
  IF kontakt IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN (
    SELECT client.id
      FROM public.client_contact contact
      JOIN public.client client ON client.id = contact.client_id
     WHERE contact.id = kontakt
       AND contact.tenant_id = kanzlei
       AND contact.active
       AND client.tenant_id = kanzlei
       AND client.allow_active
       AND client.mandate_ended_at IS NULL
       AND client.anonymized_at IS NULL
  );
END;
$function$;
