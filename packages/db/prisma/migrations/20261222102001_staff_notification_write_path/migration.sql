-- ACCESS-NOTIFICATION-RECIPIENT-001 / ACCESS-CLIENT-MODE-001 /
-- ACCESS-TENANT-RLS-001.
--
-- Hinweise von Person zu Person. notification_select zeigt einer Person nur ihre
-- eigenen und die kanzleiweiten Hinweise. Prisma liest eine neue Zeile mit
-- INSERT ... RETURNING zurück, deshalb scheiterte jeder Hinweis an eine andere
-- Person mit 42501 und rollte die auslösende Aktion zurück; fremde offene Hinweise
-- zu einem erledigten Vorgang blieben beim UPDATE still offen.
--
-- Die Leserechte bleiben unverändert. Anlegen, Erneuern und Schließen laufen für
-- STAFF über zwei eng begrenzte SECURITY-DEFINER-Funktionen nach dem Muster von
-- app.upsert_client_contact_notification:
--   * Die auslösende Person ist aktiv und hat aktuellen Zugriff auf den Mandanten
--     der Fachressource (gleiche Bedingung wie bisher in den Policies).
--   * Empfänger ist eine Person derselben Kanzlei; tenantfremde Konten und
--     Prüferkonten werden abgewiesen. Ist die Person nicht mehr aktiv oder nicht
--     mehr zugriffsberechtigt, entsteht keine Zeile und die Aktion läuft weiter.
--   * Rechercheergebnisse prüfen die Sichtbarkeit für die Person, die den Hinweis
--     erhält, nicht für die auslösende Person.
--   * Es kommt weder Kennung noch Inhalt eines Hinweises zurück.
-- An der Funktion vorbei legt STAFF nur noch eigene und kanzleiweite Zeilen an.
BEGIN;

-- Kern von app.risk_research_notification_visible ohne Bindung an den Akteur:
-- p_staff_id ist die Adressierung des Hinweises (NULL = kanzleiweit), p_viewer_id
-- die Person, deren Sicht geprüft wird. Bedingungen unverändert übernommen.
CREATE FUNCTION app.risk_research_result_visible_to_staff(
  p_tenant_id uuid, p_result_id text, p_staff_id uuid, p_viewer_id uuid
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT p_tenant_id = app.current_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.risk_research_result r
      LEFT JOIN public.risk_research_request q ON q.id = r.research_request_id AND q.tenant_id = r.tenant_id
      LEFT JOIN public.risk_marking m ON m.id = r.marking_id AND m.tenant_id = r.tenant_id
      LEFT JOIN public.risk_analysis a ON a.id = COALESCE(q.analysis_id, m.analysis_id) AND a.tenant_id = r.tenant_id
      WHERE r.id = CASE WHEN p_result_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN p_result_id::uuid END AND r.tenant_id = p_tenant_id
        AND (r.research_request_id IS NULL OR q.id IS NOT NULL)
        AND (r.marking_id IS NULL OR m.id IS NOT NULL)
        AND (q.analysis_id IS NULL OR m.analysis_id IS NULL OR q.analysis_id = m.analysis_id)
        AND (
          -- Nur ein unkorrelierter Kanzleieingang darf ohne auflösbare Analyse erscheinen.
          (p_staff_id IS NULL AND r.research_request_id IS NULL AND r.marking_id IS NULL AND r.shelf_document_id IS NULL)
          OR a.vertraulich = FALSE OR
          (a.vertraulich AND a.client_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.staff_user s
            WHERE s.id = p_viewer_id AND s.tenant_id = a.tenant_id AND s.active AND (
              EXISTS (SELECT 1 FROM public.staff_role sr WHERE sr.staff_user_id = s.id AND sr.role IN ('ADMIN', 'PARTNER'))
              OR EXISTS (SELECT 1 FROM public.client_responsibility cr WHERE cr.tenant_id = a.tenant_id
                AND cr.client_id = a.client_id AND cr.staff_id = s.id AND cr.role IN ('HAUPTBEARBEITER', 'BERUFSTRAEGER'))
              -- redactSachverhalt zeigt nur nichtleere Bereiche. JS-Offsets zählen UTF-16-Codeeinheiten.
              OR CASE WHEN m.analysis_id = a.id AND m.verantwortlich_id = s.id AND m."end" > GREATEST(0, m.start)
                THEN CASE WHEN GREATEST(0, m.start) < char_length(a.source_text) THEN TRUE
                  ELSE GREATEST(0, m.start) < char_length(regexp_replace(a.source_text, U&'[\+010000-\+10FFFF]', 'xx', 'g')) END
                ELSE FALSE END
            )
          ))
        )
    )
$function$;

CREATE OR REPLACE FUNCTION app.risk_research_notification_visible(p_tenant_id uuid, p_result_id text, p_staff_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT p_tenant_id = app.current_tenant_id()
    AND (app.current_actor_type() = 'SYSTEM' OR
         (app.current_actor_type() = 'STAFF' AND (p_staff_id IS NULL OR p_staff_id = app.current_actor_id())))
    AND app.risk_research_result_visible_to_staff(
      p_tenant_id, p_result_id, p_staff_id, COALESCE(p_staff_id, app.current_actor_id())
    )
$function$;

-- Aktive Person der Kanzlei mit aktuellem Zugriff auf p_client_id (NULL = ohne
-- Mandantenbezug). Dieselbe Entscheidung wie app.notification_staff_can_access_client,
-- aber für eine beliebige Person des Tenants; deshalb nicht an die App-Rolle vergeben.
CREATE FUNCTION app.notification_recipient_has_access(p_tenant_id uuid, p_staff_id uuid, p_client_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
  SELECT p_tenant_id = app.current_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.staff_user staff
      WHERE staff.id = p_staff_id
        AND staff.tenant_id = p_tenant_id
        AND staff.active
        AND staff.account_kind = 'STAFF'
        AND (
          p_client_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.client client
            WHERE client.id = p_client_id
              AND client.tenant_id = p_tenant_id
              AND (
                EXISTS (
                  SELECT 1 FROM public.staff_role role
                  WHERE role.staff_user_id = staff.id
                    AND role.role IN ('ADMIN', 'PARTNER')
                )
                OR (
                  client.vertraulich = FALSE
                  AND NOT EXISTS (
                    SELECT 1 FROM public.tenant_setting setting
                    WHERE setting.tenant_id = p_tenant_id
                      AND setting.key = 'access'
                      AND setting.value ->> 'clientAccessMode' = 'RESTRICTED'
                  )
                )
                OR EXISTS (
                  SELECT 1 FROM public.client_responsibility responsibility
                  WHERE responsibility.tenant_id = p_tenant_id
                    AND responsibility.client_id = p_client_id
                    AND responsibility.staff_id = staff.id
                    AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
                )
              )
          )
        )
    )
$function$;

CREATE FUNCTION app.upsert_staff_notification(
  p_tenant_id uuid,
  p_client_id uuid,
  p_staff_id uuid,
  p_kind public.notification_kind,
  p_title text,
  p_body text,
  p_href text,
  p_resource_type text,
  p_resource_id text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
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

CREATE FUNCTION app.resolve_staff_notifications(
  p_tenant_id uuid,
  p_resource_types text[],
  p_resource_ids text[],
  p_hrefs text[],
  p_kinds public.notification_kind[],
  p_staff_ids uuid[],
  p_resolved_at timestamptz
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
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

REVOKE ALL ON FUNCTION app.risk_research_result_visible_to_staff(uuid, text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.risk_research_result_visible_to_staff(uuid, text, uuid, uuid)
  TO taxtronik_app, taxtronik_owner;
REVOKE ALL ON FUNCTION app.notification_recipient_has_access(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.upsert_staff_notification(
  uuid, uuid, uuid, public.notification_kind, text, text, text, text, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.upsert_staff_notification(
  uuid, uuid, uuid, public.notification_kind, text, text, text, text, text
) TO taxtronik_app, taxtronik_owner;
REVOKE ALL ON FUNCTION app.resolve_staff_notifications(
  uuid, text[], text[], text[], public.notification_kind[], uuid[], timestamptz
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_staff_notifications(
  uuid, text[], text[], text[], public.notification_kind[], uuid[], timestamptz
) TO taxtronik_app, taxtronik_owner;

-- Die Empfängerprüfung lässt sich nicht mehr per direktem INSERT umgehen: STAFF
-- schreibt unmittelbar nur noch eigene und kanzleiweite Zeilen. SYSTEM und der
-- Ausschluss von CLIENT_CONTACT bleiben wie in 20260830234000.
DROP POLICY "notification_insert" ON public."notification";

CREATE POLICY "notification_insert"
  ON public."notification"
  FOR INSERT
  WITH CHECK (
    "tenant_id" = app.current_tenant_id()
    AND (
      app.current_actor_type() = 'SYSTEM'
      OR (
        app.current_actor_type() = 'STAFF'
        AND app.notification_staff_actor_is_active(
          "tenant_id",
          app.current_actor_id()
        )
        AND ("staff_id" IS NULL OR "staff_id" = app.current_actor_id())
        AND (
          (
            "client_id" IS NULL
            AND app.notification_neutral_scope_is_valid(
              "tenant_id",
              "resource_type",
              "resource_id"
            )
          )
          OR (
            app.notification_resource_matches_client(
              "tenant_id",
              "resource_type",
              "resource_id",
              "client_id"
            )
            AND app.notification_staff_can_access_client(
              "tenant_id",
              app.current_actor_id(),
              "client_id"
            )
          )
        )
      )
    )
  );

COMMIT;
