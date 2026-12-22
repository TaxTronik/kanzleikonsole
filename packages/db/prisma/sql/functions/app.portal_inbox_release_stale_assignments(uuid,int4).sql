CREATE OR REPLACE FUNCTION app.portal_inbox_release_stale_assignments(p_staff_id uuid, p_limit integer)
 RETURNS TABLE(thread_id uuid, previous_staff_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
BEGIN
  IF v_tenant_id IS NULL OR NOT (
    app.current_actor_type() = 'SYSTEM'
    OR (
      app.current_actor_type() = 'STAFF'
      AND EXISTS (
        SELECT 1
          FROM public.staff_user staff
          JOIN public.staff_role role ON role.staff_user_id = staff.id
         WHERE staff.id = app.current_actor_id()
           AND staff.tenant_id = v_tenant_id
           AND staff.active
           AND role.role IN ('ADMIN', 'PARTNER')
      )
    )
  ) THEN
    RAISE EXCEPTION 'Verwaiste Zuweisungen lösen nur System und Kanzleileitung'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
    -- Der Zugriff wird je Person und Mandant einmal geprüft, nicht je Verlauf.
    WITH zuordnung AS MATERIALIZED (
      SELECT DISTINCT thread.assigned_staff_id AS staff_id, thread.client_id
        FROM public.portal_inbox_thread thread
       WHERE thread.tenant_id = v_tenant_id
         AND thread.status = 'OPEN'
         AND thread.assigned_staff_id IS NOT NULL
         AND (p_staff_id IS NULL OR thread.assigned_staff_id = p_staff_id)
    ),
    verwaist AS MATERIALIZED (
      SELECT zuordnung.staff_id, zuordnung.client_id
        FROM zuordnung
       WHERE NOT app.portal_inbox_staff_recipient_access(
         v_tenant_id, zuordnung.staff_id, zuordnung.client_id
       )
    ),
    gesperrt AS MATERIALIZED (
      SELECT thread.id, thread.assigned_staff_id
        FROM public.portal_inbox_thread thread
        JOIN verwaist
          ON verwaist.staff_id = thread.assigned_staff_id
         AND verwaist.client_id = thread.client_id
       WHERE thread.tenant_id = v_tenant_id
         AND thread.status = 'OPEN'
       ORDER BY thread.id
       LIMIT p_limit
         FOR UPDATE OF thread
    )
    UPDATE public.portal_inbox_thread thread
       SET assigned_staff_id = NULL,
           updated_at = CURRENT_TIMESTAMP
      FROM gesperrt
     WHERE thread.id = gesperrt.id
    RETURNING thread.id, gesperrt.assigned_staff_id;
END;
$function$;
