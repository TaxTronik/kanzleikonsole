CREATE OR REPLACE FUNCTION app.portal_inbox_recipients(p_thread_id uuid)
 RETURNS TABLE(staff_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_client_id UUID := app.portal_eigener_mandant();
  v_thread public.portal_inbox_thread;
BEGIN
  SELECT * INTO v_thread
    FROM public.portal_inbox_thread thread
   WHERE thread.id = p_thread_id
     AND thread.tenant_id = app.current_tenant_id()
     AND thread.client_id = v_client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Nachrichtenverlauf gehört nicht zum eigenen Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
    WITH kandidat AS (
      SELECT v_thread.assigned_staff_id AS id, 1 AS stufe
      UNION ALL
      SELECT zustaendig.staff_id, 2
        FROM public.client_responsibility zustaendig
       WHERE zustaendig.tenant_id = v_thread.tenant_id
         AND zustaendig.client_id = v_thread.client_id
         AND zustaendig.role = 'HAUPTBEARBEITER'
    ), berechtigt AS (
      SELECT kandidat.id, kandidat.stufe
        FROM kandidat
       WHERE (
           EXISTS (
             SELECT 1 FROM public.staff_permission recht
              WHERE recht.staff_user_id = kandidat.id
                AND recht.permission = 'PORTAL_INBOX_MANAGE'
           ) OR EXISTS (
             SELECT 1 FROM public.staff_role rolle
              WHERE rolle.staff_user_id = kandidat.id AND rolle.role IN ('ADMIN', 'PARTNER')
           )
         )
         AND app.notification_recipient_has_access(
               v_thread.tenant_id, kandidat.id, v_thread.client_id)
    )
    SELECT person.id FROM berechtigt person
     WHERE person.stufe = (SELECT min(berechtigt.stufe) FROM berechtigt)
     ORDER BY person.id;
  IF FOUND THEN RETURN; END IF;

  RETURN QUERY
    SELECT leitung.staff_id FROM app.client_management_recipients(v_thread.client_id) leitung;
END;
$function$;
