CREATE OR REPLACE FUNCTION app.client_event_recipients(p_client_id uuid, p_preferred_staff_id uuid DEFAULT NULL::uuid, p_roles public.client_responsibility_role[] DEFAULT NULL::public.client_responsibility_role[])
 RETURNS TABLE(staff_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
BEGIN
  -- Fragebogen und eingehende Mail lösen als Systemprozess aus, alles andere der Kontakt.
  IF app.current_actor_type() IS DISTINCT FROM 'SYSTEM'
     AND app.portal_eigener_mandant(TRUE) IS DISTINCT FROM p_client_id THEN
    RAISE EXCEPTION 'Empfänger nur zum eigenen Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF app.notification_recipient_has_access(v_tenant_id, p_preferred_staff_id, p_client_id) THEN
    RETURN QUERY SELECT p_preferred_staff_id;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT zustaendig.staff_id
      FROM public.client_responsibility zustaendig
     WHERE zustaendig.tenant_id = v_tenant_id
       AND zustaendig.client_id = p_client_id
       AND (p_roles IS NULL OR zustaendig.role = ANY (p_roles))
     GROUP BY zustaendig.staff_id
    HAVING app.notification_recipient_has_access(v_tenant_id, zustaendig.staff_id, p_client_id)
     ORDER BY min(zustaendig.created_at), zustaendig.staff_id;
  IF FOUND THEN RETURN; END IF;

  RETURN QUERY SELECT leitung.staff_id FROM app.client_management_recipients(p_client_id) leitung;
END;
$function$;
