CREATE OR REPLACE FUNCTION app.login_link_request_for_contact(p_contact_id uuid)
 RETURNS TABLE(outcome text, request_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_email public.citext;
  v_client_id uuid;
  v_open boolean;
BEGIN
  SELECT kontakt.email, kontakt.client_id,
         kontakt.active AND mandant.allow_active AND mandant.anonymized_at IS NULL
           AND mandant.mandate_ended_at IS NULL
    INTO v_email, v_client_id, v_open
    FROM public.client_contact kontakt
    JOIN public.client mandant
      ON mandant.id = kontakt.client_id AND mandant.tenant_id = kontakt.tenant_id
   WHERE kontakt.id = p_contact_id
     AND kontakt.tenant_id = app.current_tenant_id();
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF'
     OR app.notification_staff_can_access_client(
          app.current_tenant_id(), app.current_actor_id(), v_client_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Kein Zugriff auf den Ansprechpartner'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT v_open THEN
    RETURN QUERY SELECT 'NOT_ELIGIBLE'::text, NULL::uuid;
    RETURN;
  END IF;
  request_id := app.login_link_request_open(
    app.current_tenant_id(), v_email, p_contact_id, NULL, FALSE
  );
  outcome := CASE WHEN request_id IS NULL THEN 'RATE_LIMITED' ELSE 'QUEUED' END;
  RETURN NEXT;
END;
$function$;
