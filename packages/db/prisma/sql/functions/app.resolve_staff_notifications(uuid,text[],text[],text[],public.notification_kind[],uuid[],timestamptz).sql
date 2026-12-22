CREATE OR REPLACE FUNCTION app.resolve_staff_notifications(p_tenant_id uuid, p_resource_types text[], p_resource_ids text[], p_hrefs text[], p_kinds public.notification_kind[], p_staff_ids uuid[], p_resolved_at timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  actor_id UUID := app.current_actor_id();
  resource_count INTEGER := COALESCE(pg_catalog.cardinality(p_resource_types), 0);
  resolved_count INTEGER;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF'
     OR app.current_tenant_id() IS DISTINCT FROM p_tenant_id
     OR NOT app.notification_recipient_has_access(p_tenant_id, actor_id, NULL) THEN
    RAISE EXCEPTION 'Nur eine aktive Person der Kanzlei darf Hinweise schließen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Ohne Vorgang oder Ziel wäre es eine kanzleiweite Bereinigung; die bleibt den
  -- Systemjobs vorbehalten.
  IF resource_count <> COALESCE(pg_catalog.cardinality(p_resource_ids), 0)
     OR (resource_count = 0 AND COALESCE(pg_catalog.cardinality(p_hrefs), 0) = 0)
     OR p_resolved_at IS NULL THEN
    RAISE EXCEPTION 'Hinweise lassen sich nur zu benannten Vorgängen schließen'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Bedingungen je Zeile wie in notification_update und den restriktiven Policies,
  -- nur ohne die Beschränkung auf eigene und kanzleiweite Hinweise: Der Vorgang ist
  -- für alle Beteiligten erledigt. MATERIALIZED, weil der Planer die Prüfungen sonst
  -- je nach Statistik auf alle offenen Hinweise der Kanzlei anwendet.
  WITH candidate AS MATERIALIZED (
    SELECT notification.id, notification.client_id, notification.staff_id,
           notification.kind, notification.resource_type, notification.resource_id
      FROM unnest(p_resource_types, p_resource_ids) AS reference(resource_type, resource_id)
      JOIN public.notification notification
        ON notification.tenant_id = p_tenant_id
       AND notification.resource_type = reference.resource_type
       AND notification.resource_id = reference.resource_id
       AND notification.read_at IS NULL
    UNION
    -- Ohne Ziel-Links entfällt dieser Zweig, der alle offenen Hinweise durchsucht.
    SELECT notification.id, notification.client_id, notification.staff_id,
           notification.kind, notification.resource_type, notification.resource_id
      FROM public.notification notification
     WHERE COALESCE(pg_catalog.cardinality(p_hrefs), 0) > 0
       AND notification.tenant_id = p_tenant_id
       AND notification.read_at IS NULL
       AND notification.href = ANY (p_hrefs)
  )
  UPDATE public.notification target
     SET read_at = p_resolved_at AT TIME ZONE 'UTC'
    FROM candidate
   WHERE target.id = candidate.id
     AND target.read_at IS NULL
     AND (COALESCE(pg_catalog.cardinality(p_kinds), 0) = 0 OR candidate.kind = ANY (p_kinds))
     AND (
       COALESCE(pg_catalog.cardinality(p_staff_ids), 0) = 0
       OR candidate.staff_id = ANY (p_staff_ids)
     )
     AND CASE
       WHEN candidate.client_id IS NULL THEN app.notification_neutral_scope_is_valid(
         p_tenant_id, candidate.resource_type, candidate.resource_id
       )
       ELSE app.notification_resource_matches_client(
         p_tenant_id, candidate.resource_type, candidate.resource_id, candidate.client_id
       ) AND app.notification_recipient_has_access(p_tenant_id, actor_id, candidate.client_id)
     END
     AND CASE candidate.resource_type
       WHEN 'document' THEN
         app.document_payroll_scope_allowed(p_tenant_id, candidate.resource_id)
         AND app.mandate_artifact_document_allowed(p_tenant_id, candidate.resource_id)
       WHEN 'risk_research_result' THEN app.risk_research_result_visible_to_staff(
         p_tenant_id,
         candidate.resource_id,
         CASE WHEN candidate.staff_id IS NOT NULL THEN actor_id END,
         actor_id
       )
       ELSE TRUE
     END
     -- Posteingang: eigenes Recht nötig. portal_inbox_notification_guard weist jede
     -- Änderung zurück, sobald der Empfänger das Recht verloren hat; dessen Hinweis
     -- ist dann ohnehin unsichtbar.
     AND CASE WHEN candidate.kind = 'PORTAL_INBOX_ACTIVITY' THEN
       app.portal_inbox_staff_access(p_tenant_id, candidate.client_id)
       AND app.portal_inbox_staff_recipient_access(
         p_tenant_id, candidate.staff_id, candidate.client_id
       )
     ELSE TRUE END;
  GET DIAGNOSTICS resolved_count = ROW_COUNT;
  RETURN resolved_count;
END;
$function$;
