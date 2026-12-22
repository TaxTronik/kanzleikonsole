CREATE OR REPLACE FUNCTION app.upsert_staff_notification(p_tenant_id uuid, p_client_id uuid, p_staff_id uuid, p_kind public.notification_kind, p_title text, p_body text, p_href text, p_resource_type text, p_resource_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  actor_id UUID := app.current_actor_id();
  scope RECORD;
  written_at TIMESTAMP;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF'
     OR app.current_tenant_id() IS DISTINCT FROM p_tenant_id
     OR NOT app.notification_recipient_has_access(p_tenant_id, actor_id, NULL) THEN
    RAISE EXCEPTION 'Nur eine aktive Person der Kanzlei darf Hinweise an andere erzeugen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Der Mandantenposteingang meldet inhaltsneutral über
  -- app.notify_portal_inbox_activity.
  IF p_kind = 'PORTAL_INBOX_ACTIVITY' THEN
    RAISE EXCEPTION 'Hinweise des Mandantenposteingangs haben einen eigenen Weg'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_resource_type IS NULL AND p_resource_id IS NOT NULL THEN
    RAISE EXCEPTION 'Notification-Ressourcenlink ist nur halb gesetzt'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO scope
    FROM app.notification_resource_scope(p_tenant_id, p_resource_type, p_resource_id);
  IF NOT scope.resource_is_known THEN
    RAISE EXCEPTION 'Unklassifizierter Notification-Ressourcentyp: %', p_resource_type
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT scope.resource_was_found THEN
    RAISE EXCEPTION 'Bekannte Notification-Ressource existiert nicht im Tenant-Scope (%:%)',
      p_resource_type, p_resource_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF p_client_id IS NOT NULL AND p_client_id IS DISTINCT FROM scope.resolved_client_id THEN
    RAISE EXCEPTION 'Notification.client_id widerspricht dem bekannten Fachobjekt'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  -- Auslösende Person: aktueller Zugriff wie in notification_insert und den
  -- restriktiven Dokument-Policies.
  IF NOT app.notification_recipient_has_access(p_tenant_id, actor_id, scope.resolved_client_id)
     OR (
       p_resource_type = 'document'
       AND NOT (
         app.document_payroll_scope_allowed(p_tenant_id, p_resource_id)
         AND app.mandate_artifact_document_allowed(p_tenant_id, p_resource_id)
       )
     ) THEN
    RAISE EXCEPTION 'Kein aktueller Zugriff auf den Mandanten des Hinweises'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Empfänger: immer eine Person dieser Kanzlei. FOR KEY SHARE hält das Konto bis
  -- zum Ende der Transaktion fest wie der Ableitungstrigger.
  IF p_staff_id IS NOT NULL THEN
    PERFORM 1
      FROM public.staff_user staff
     WHERE staff.id = p_staff_id
       AND staff.tenant_id = p_tenant_id
       AND staff.account_kind = 'STAFF'
     FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Notification-Empfänger gehört nicht zur Kanzlei'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- Früher zuständig, inzwischen ausgeschieden oder ohne Zugriff: Der Vorgang
    -- läuft weiter, der Hinweis entfällt. TRUE ist konstant, damit das Ergebnis
    -- nichts über die Rechte der anderen Person verrät.
    IF NOT app.notification_recipient_has_access(
      p_tenant_id, p_staff_id, scope.resolved_client_id
    ) THEN
      RETURN TRUE;
    END IF;
  END IF;
  IF p_resource_type = 'risk_research_result'
     AND NOT app.risk_research_result_visible_to_staff(
       p_tenant_id, p_resource_id, p_staff_id, COALESCE(p_staff_id, actor_id)
     ) THEN
    RETURN TRUE;
  END IF;

  -- Derselbe Schlüssel wie notificationLockKey() in packages/db/src/notification.ts:
  -- Systemjobs, Portal und Personen serialisieren gemeinsam.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'notify:' || p_tenant_id::TEXT
      || ':' || COALESCE(p_staff_id::TEXT, '')
      || ':' || p_kind::TEXT
      || ':' || COALESCE(p_resource_type, '')
      || ':' || COALESCE(p_resource_id, ''),
    0
  ));

  -- created_at und read_at sind Zeitstempel ohne Zone in UTC (Prisma).
  written_at := pg_catalog.clock_timestamp() AT TIME ZONE 'UTC';

  -- Ein offener Hinweis desselben Schlüssels wird erneuert statt verdoppelt.
  UPDATE public.notification notification
     SET title = p_title, body = p_body, href = p_href, created_at = written_at
   WHERE notification.id = (
     SELECT candidate.id
       FROM public.notification candidate
      WHERE candidate.tenant_id = p_tenant_id
        AND candidate.client_id IS NOT DISTINCT FROM scope.resolved_client_id
        AND candidate.staff_id IS NOT DISTINCT FROM p_staff_id
        AND candidate.kind = p_kind
        AND candidate.resource_type IS NOT DISTINCT FROM p_resource_type
        AND candidate.resource_id IS NOT DISTINCT FROM p_resource_id
        AND candidate.read_at IS NULL
      ORDER BY candidate.created_at DESC, candidate.id DESC
      LIMIT 1
      FOR UPDATE
   );
  IF FOUND THEN
    RETURN TRUE;
  END IF;

  INSERT INTO public.notification (
    tenant_id, client_id, staff_id, kind, title, body, href,
    resource_type, resource_id, created_at
  ) VALUES (
    p_tenant_id, scope.resolved_client_id, p_staff_id, p_kind, p_title, p_body, p_href,
    p_resource_type, p_resource_id, written_at
  );
  RETURN TRUE;
END;
$function$;
