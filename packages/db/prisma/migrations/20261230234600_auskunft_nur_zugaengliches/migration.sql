-- ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001, ACCESS-NOTIFICATION-RECIPIENT-001,
-- ACCESS-SEARCH-SCOPE-001.
--
-- Funktionen mit Eigentümerrecht umgehen RLS. Diese antworteten zu Vorgängen, die die
-- fragende Person nicht öffnen darf, anders als zu unbekannten, oder nannten sie:
-- - wer einen vertraulichen Mandanten betreut (staff_client_access_pairs)
-- - Lohnunterlagen, vertrauliche Analysen und Übergabeakten in der Titelsuche
-- - Kanzleidokumente für Prüferkonten (document_title_search_candidates)
-- - Bestand und Mandant eines Vorgangs (notification_resource_scope und seine Aufrufer),
--   auch eines internen für Kontakte und eines Dokuments mit Lohn-, Analyse- oder
--   Übergabebezug (document_payroll_scope_allowed, mandate_artifact_document_allowed)
-- - vorhandene Konten beim Widerruf von Sicherheitsschlüsseln (lock_staff_account_recovery,
--   revoke_staff_webauthn_credentials_for_*)
-- Ein Kontakt konnte der Kanzlei außerdem Hinweise mit beliebiger Adresse schicken und ihre
-- Fristwarnungen als gelesen markieren.
--
-- Hilfsfunktionen der Trigger antworten nur, wenn pg_trigger_depth() > 0 ist. Eine eigene
-- temporäre Tabelle mit eigenem Trigger erfüllte das; sie verdeckte in einer
-- wiederverwendeten Verbindung auch die echte Tabelle. Die Anwendung legt keine temporären
-- Tabellen an; das Recht dazu hatte jede Rolle über PUBLIC.
BEGIN;

CREATE OR REPLACE FUNCTION app.staff_client_access_pairs(p_client_ids uuid[], p_staff_ids uuid[])
 RETURNS TABLE(client_id uuid, staff_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  -- p_client_ids[i] gehört zu p_staff_ids[i].
  SELECT DISTINCT pair.client_id, pair.staff_id
    FROM unnest(p_client_ids, p_staff_ids) AS pair(client_id, staff_id)
   -- Ohne Mandant hieße „hat Zugriff“ in der Prüfung unten nur „gehört zur Kanzlei“.
   WHERE pair.client_id IS NOT NULL
     -- Personal fragt nur zu Mandanten, die es selbst öffnen darf. Kontakte erhalten ihre
     -- Empfänger über app.client_event_recipients.
     AND (
       (SELECT app.client_scope() = 'ALL')
       OR ((SELECT app.current_actor_type() = 'STAFF')
           AND app.notification_recipient_has_access(
             app.current_tenant_id(), app.current_actor_id(), pair.client_id))
     )
     AND app.notification_recipient_has_access(
       app.current_tenant_id(), pair.staff_id, pair.client_id)
$function$;

CREATE OR REPLACE FUNCTION app.staff_search_candidates(p_kind text, p_term text, p_limit integer, p_offset integer)
 RETURNS TABLE(candidate_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
  v_actor_id UUID := app.current_actor_id();
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_offset INTEGER := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 1000);
  v_pattern TEXT;
  v_scope TEXT;
  v_own UUID[];
  v_list UUID[] := '{}';
  v_payroll BOOLEAN;
BEGIN
  IF v_tenant_id IS NULL OR p_term IS NULL
     OR app.current_actor_type() IS DISTINCT FROM 'STAFF' THEN
    RETURN;
  END IF;

  -- Mandantenzugriff einmal je Aufruf: ALL = Leitung, ONLY = nur v_list
  -- (RESTRICTED), EXCEPT = alle außer v_list (vertrauliche ohne Zuständigkeit).
  SELECT CASE
           WHEN EXISTS (
             SELECT 1 FROM public.staff_role role
              WHERE role.staff_user_id = staff.id AND role.role IN ('ADMIN', 'PARTNER')
           ) THEN 'ALL'
           WHEN EXISTS (
             SELECT 1 FROM public.tenant_setting setting
              WHERE setting.tenant_id = v_tenant_id
                AND setting.key = 'access'
                AND setting.value ->> 'clientAccessMode' = 'RESTRICTED'
           ) THEN 'ONLY'
           ELSE 'EXCEPT'
         END
    INTO v_scope
    FROM public.staff_user staff
   WHERE staff.id = v_actor_id
     AND staff.tenant_id = v_tenant_id
     AND staff.active
     AND staff.account_kind = 'STAFF';
  IF v_scope IS NULL THEN
    RETURN;
  END IF;
  IF v_scope <> 'ALL' THEN
    v_own := ARRAY(
      SELECT responsibility.client_id
        FROM public.client_responsibility responsibility
       WHERE responsibility.tenant_id = v_tenant_id
         AND responsibility.staff_id = v_actor_id
         AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
    );
    v_list := CASE v_scope
      WHEN 'ONLY' THEN v_own
      ELSE ARRAY(
        SELECT c.id
          FROM public.client c
         WHERE c.tenant_id = v_tenant_id AND c.vertraulich AND c.id <> ALL (v_own)
      )
    END;
  END IF;

  -- Teilstringsuche wie Prisma `contains`: LIKE-Metazeichen wörtlich; ein
  -- leerer Begriff trifft wie dort alles.
  v_pattern := '%' || replace(replace(replace(p_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  CASE p_kind
    WHEN 'client' THEN
      RETURN QUERY
        SELECT c.id
          FROM public.client c
         WHERE c.tenant_id = v_tenant_id
           AND CASE v_scope
                 WHEN 'ALL' THEN TRUE
                 WHEN 'ONLY' THEN c.id = ANY (v_list)
                 ELSE c.id <> ALL (v_list)
               END
           AND (c.name ILIKE v_pattern OR c.datev_no ILIKE v_pattern
             OR c.addison_no ILIKE v_pattern OR c.vat_id ILIKE v_pattern)
         ORDER BY c.name, c.id
         LIMIT v_limit OFFSET v_offset;
    WHEN 'request' THEN
      RETURN QUERY
        SELECT r.id
          FROM public.request r
         WHERE r.tenant_id = v_tenant_id
           AND CASE v_scope
                 WHEN 'ALL' THEN TRUE
                 WHEN 'ONLY' THEN r.client_id = ANY (v_list)
                 ELSE r.client_id <> ALL (v_list)
               END
           AND (r.title ILIKE v_pattern OR r.description ILIKE v_pattern)
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT v_limit OFFSET v_offset;
    WHEN 'document' THEN
      v_payroll := app.staff_has_permission('PAYROLL_MANAGE');
      RETURN QUERY
        SELECT d.id
          FROM public.document d
         WHERE d.tenant_id = v_tenant_id
           AND d.deleted_at IS NULL
           -- Kanzleidokumente ohne Mandant; vertrauliche sieht nur die Leitung.
           AND (NOT d.vertraulich OR v_scope = 'ALL')
           AND (d.client_id IS NULL OR CASE v_scope
                 WHEN 'ALL' THEN TRUE
                 WHEN 'ONLY' THEN d.client_id = ANY (v_list)
                 ELSE d.client_id <> ALL (v_list)
               END)
           AND d.title ILIKE v_pattern
           -- Wie die restriktiven Policies der Tabelle.
           AND (NOT d.requires_payroll_access OR v_payroll)
           AND (d.analysis_id IS NULL
             OR d.analysis_id IN (SELECT app.visible_risk_analysis_ids()))
           AND (NOT d.has_mandate_artifact
             OR app.mandate_artifact_document_allowed(d.tenant_id, d.id::text))
         ORDER BY d.created_at DESC, d.id DESC
         LIMIT v_limit OFFSET v_offset;
    WHEN 'invoice' THEN
      RETURN QUERY
        SELECT i.id
          FROM public.invoice i
         WHERE i.tenant_id = v_tenant_id
           AND CASE v_scope
                 WHEN 'ALL' THEN TRUE
                 WHEN 'ONLY' THEN i.client_id = ANY (v_list)
                 ELSE i.client_id <> ALL (v_list)
               END
           AND (i.number ILIKE v_pattern OR i.subject ILIKE v_pattern)
         ORDER BY i.issue_date DESC, i.id DESC
         LIMIT v_limit OFFSET v_offset;
    ELSE
      RETURN;
  END CASE;
END;
$function$;

CREATE OR REPLACE FUNCTION app.mandate_artifact_sources_valid(aid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.mandate_artifact a WHERE a.id=aid AND a.tenant_id=app.current_tenant_id() AND app.mandate_artifact_allowed(a.id) AND
  (a.kind='STRUCTURE' OR (a.kind='OFFBOARDING' AND jsonb_typeof(a.manifest->'snapshot'->'documents')='array'
   AND jsonb_array_length(a.manifest->'snapshot'->'documents')=(SELECT count(*) FROM public.mandate_artifact_source s WHERE s.artifact_id=a.id)
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(a.manifest->'snapshot'->'documents') expected WHERE NOT EXISTS(
    SELECT 1 FROM public.mandate_artifact_source s JOIN public.document_version v ON v.id=s.document_version_id JOIN public.document d ON d.id=v.document_id
    WHERE s.artifact_id=a.id AND v.id::text=expected->>'versionId' AND d.id::text=expected->>'documentId'
    AND d.tenant_id=a.tenant_id AND d.client_id=a.client_id AND encode(v.sha256,'hex')=s.source_hash AND s.source_hash=expected->>'sha256'
    AND d.classification::text=expected->>'classification' AND d.requires_payroll_access::text=expected->>'requiresPayrollAccess'
    AND v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL AND d.deleted_at IS NULL AND d.gwg_destroyed_at IS NULL AND d.gwg_destruction_requested_at IS NULL
   )))))
$function$;

-- Wie die Policies der Tabelle document für Personal; verborgen und unbekannt sind FALSE.
-- Baustein, für die Anwendung nicht ausführbar.
CREATE FUNCTION app.staff_document_visible(p_document_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.document d
     WHERE d.id = p_document_id
       AND d.tenant_id = app.current_tenant_id()
       AND app.current_actor_type() = 'STAFF'
       AND app.notification_recipient_has_access(d.tenant_id, app.current_actor_id(), d.client_id)
       AND (NOT d.requires_payroll_access OR app.staff_has_permission('PAYROLL_MANAGE'))
       AND (NOT d.vertraulich OR app.confidential_document_access(d.tenant_id))
       AND (d.analysis_id IS NULL
         OR d.analysis_id IN (SELECT app.visible_risk_analysis_ids()))
       AND NOT EXISTS (
         SELECT 1 FROM public.mandate_artifact artefakt
          WHERE artefakt.tenant_id = d.tenant_id
            AND artefakt.document_id = d.id
            AND NOT app.mandate_artifact_sources_valid(artefakt.id))
  )
$function$;
REVOKE ALL ON FUNCTION app.staff_document_visible(uuid) FROM PUBLIC;

-- Beide Prüfungen stehen in Policies, die Anwendung kann sie also aufrufen. Sie antworteten
-- zu einem unbekannten Dokument TRUE und zu einem verborgenen FALSE.
CREATE OR REPLACE FUNCTION app.document_payroll_scope_allowed(tid uuid, did text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT COALESCE(tid = app.current_tenant_id() AND (
    app.current_actor_type() = 'SYSTEM'
    OR app.staff_document_visible(app.canonical_uuid_or_null(did))
  ), FALSE)
$function$;

CREATE OR REPLACE FUNCTION app.mandate_artifact_document_allowed(tid uuid, did text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT COALESCE(tid = app.current_tenant_id() AND CASE app.current_actor_type()
    WHEN 'SYSTEM' THEN NOT EXISTS (
      SELECT 1 FROM public.mandate_artifact artefakt
       WHERE artefakt.tenant_id = tid
         AND artefakt.document_id = app.canonical_uuid_or_null(did)
         AND NOT app.mandate_artifact_sources_valid(artefakt.id))
    ELSE app.staff_document_visible(app.canonical_uuid_or_null(did))
  END, FALSE)
$function$;

-- Eigentümerrecht, damit die Anwendung den Kern nicht selbst mit einer fremden Person
-- aufrufen kann: Eine Person der Kanzlei fragt nur für sich.
CREATE OR REPLACE FUNCTION app.risk_research_notification_visible(p_tenant_id uuid, p_result_id text, p_staff_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_tenant_id = app.current_tenant_id()
    AND (app.current_actor_type() = 'SYSTEM' OR
         (app.current_actor_type() = 'STAFF' AND (p_staff_id IS NULL OR p_staff_id = app.current_actor_id())))
    AND app.risk_research_result_visible_to_staff(
      p_tenant_id, p_result_id, p_staff_id, COALESCE(p_staff_id, app.current_actor_id())
    )
$function$;
REVOKE ALL ON FUNCTION app.risk_research_result_visible_to_staff(uuid, text, uuid, uuid)
  FROM taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.notification_resource_scope(p_tenant_id uuid, p_resource_type text, p_resource_id text, OUT resource_is_known boolean, OUT resource_was_found boolean, OUT resolved_client_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_resource_uuid UUID;
  -- Wer einen Vorgang ohne Mandant außer der Leitung öffnen darf.
  v_beteiligte UUID[];
BEGIN
  IF app.current_tenant_id() IS DISTINCT FROM p_tenant_id THEN
    resource_is_known := FALSE;
    resource_was_found := FALSE;
    resolved_client_id := NULL;
    RETURN;
  END IF;

  resource_is_known := TRUE;
  resource_was_found := FALSE;
  resolved_client_id := NULL;

  IF p_resource_type IS NULL AND p_resource_id IS NULL THEN
    resource_was_found := TRUE;
    RETURN;
  ELSIF p_resource_type IS NULL THEN
    resource_is_known := FALSE;
    RETURN;
  END IF;

  -- Ein Kontakt meldet der Kanzlei nur diese Vorgänge; alle übrigen kennt er hier nicht.
  IF app.current_actor_type() = 'CLIENT_CONTACT' AND p_resource_type NOT IN (
    'appointment_request', 'client_master_change_request', 'form_submission', 'request'
  ) THEN
    RETURN;
  END IF;

  v_resource_uuid := app.canonical_uuid_or_null(p_resource_id);

  CASE p_resource_type
    WHEN 'tax_notice' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.tax_notice source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'client_reminder' THEN
      SELECT source.client_id, ARRAY(
               SELECT assignee.staff_id FROM public.client_reminder_assignee assignee
                WHERE assignee.reminder_id = source.id) || source.created_by_staff
        INTO resolved_client_id, v_beteiligte
        FROM public.client_reminder source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'pending_binder' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.pending_binder source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'tax_deadline' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.tax_deadline source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'request' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.request source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'form_submission' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.form_submission source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'invoice' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.invoice source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'gwg_check' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.gwg_check source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'power_of_attorney' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.power_of_attorney source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'phone_note' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.phone_note source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'client' THEN
      SELECT source.id INTO resolved_client_id
        FROM public.client source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'document' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.document source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'appointment' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.appointment source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'appointment_request' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.appointment_request source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'client_master_change_request' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.client_master_change_request source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'client_contact' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.client_contact source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'client_consent' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.client_consent source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'client_reminder_note' THEN
      SELECT reminder.client_id, ARRAY(
               SELECT assignee.staff_id FROM public.client_reminder_assignee assignee
                WHERE assignee.reminder_id = reminder.id) || reminder.created_by_staff
        INTO resolved_client_id, v_beteiligte
        FROM public.client_reminder_note note
        JOIN public.client_reminder reminder
          ON reminder.id = note.reminder_id
         AND reminder.tenant_id = note.tenant_id
       WHERE note.tenant_id = p_tenant_id
         AND note.id = v_resource_uuid;
    WHEN 'gwg_onboarding_invite' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.gwg_onboarding_invite source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'gwg_id_document' THEN
      SELECT check_row.client_id INTO resolved_client_id
        FROM public.gwg_id_document id_document
        JOIN public.gwg_check check_row
          ON check_row.id = id_document.gwg_check_id
       WHERE check_row.tenant_id = p_tenant_id
         AND id_document.id = v_resource_uuid;
    WHEN 'risk_marking' THEN
      SELECT analysis.client_id INTO resolved_client_id
        FROM public.risk_marking marking
        JOIN public.risk_analysis analysis
          ON analysis.id = marking.analysis_id
         AND analysis.tenant_id = marking.tenant_id
       WHERE marking.tenant_id = p_tenant_id
         AND marking.id = v_resource_uuid;
    WHEN 'risk_research_result' THEN
      SELECT COALESCE(
        request_analysis.client_id,
        marking_analysis.client_id,
        shelf.client_id
      ) INTO resolved_client_id
        FROM public.risk_research_result result
        LEFT JOIN public.risk_research_request research_request
          ON research_request.id = result.research_request_id
         AND research_request.tenant_id = result.tenant_id
        LEFT JOIN public.risk_analysis request_analysis
          ON request_analysis.id = research_request.analysis_id
         AND request_analysis.tenant_id = result.tenant_id
        LEFT JOIN public.risk_marking marking
          ON marking.id = result.marking_id
         AND marking.tenant_id = result.tenant_id
        LEFT JOIN public.risk_analysis marking_analysis
          ON marking_analysis.id = marking.analysis_id
         AND marking_analysis.tenant_id = result.tenant_id
        LEFT JOIN public.document shelf
          ON shelf.id = result.shelf_document_id
         AND shelf.tenant_id = result.tenant_id
       WHERE result.tenant_id = p_tenant_id
         AND result.id = v_resource_uuid;
    WHEN 'portal_inbox_thread' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.portal_inbox_thread source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'vacation_request' THEN
      SELECT NULL::UUID, ARRAY[source.staff_id] INTO resolved_client_id, v_beteiligte
        FROM public.vacation_request source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'absence' THEN
      SELECT NULL::UUID, ARRAY[source.staff_id] INTO resolved_client_id, v_beteiligte
        FROM public.absence source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'tenant' THEN
      SELECT NULL::UUID INTO resolved_client_id
        FROM public.tenant source
       WHERE source.id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'audit_log', 'backup_drill', 'mail', 'staff_user', 'tax_news_item' THEN
      resource_was_found := TRUE;
      RETURN;
    ELSE
      resource_is_known := FALSE;
      RETURN;
  END CASE;

  resource_was_found := FOUND;

  -- Einen Vorgang, den die fragende Person nicht öffnen darf, gibt es für sie nicht.
  -- Ohne Mandant gelten je Art die Bedingungen der Policy ihrer Tabelle.
  IF resource_was_found AND app.current_actor_type() IS DISTINCT FROM 'SYSTEM' THEN
    resource_was_found := CASE app.current_actor_type()
      WHEN 'STAFF' THEN
        app.notification_recipient_has_access(
          p_tenant_id, app.current_actor_id(), resolved_client_id)
        AND CASE
          WHEN p_resource_type = 'document' THEN app.staff_document_visible(v_resource_uuid)
          WHEN p_resource_type = 'portal_inbox_thread' THEN
            app.staff_has_permission('PORTAL_INBOX_MANAGE')
          WHEN p_resource_type IN ('absence', 'vacation_request') THEN
            app.current_actor_id() = ANY (v_beteiligte)
            OR app.staff_has_permission('ABSENCE_DECIDE')
          WHEN resolved_client_id IS NULL
            AND p_resource_type IN ('client_reminder', 'client_reminder_note') THEN
            app.current_actor_id() = ANY (v_beteiligte) OR app.client_scope() = 'ALL'
          WHEN resolved_client_id IS NULL AND p_resource_type = 'risk_marking' THEN
            app.client_scope() = 'ALL'
          WHEN resolved_client_id IS NULL AND p_resource_type = 'risk_research_result' THEN
            app.risk_research_notification_visible(p_tenant_id, p_resource_id, NULL)
          ELSE TRUE
        END
      WHEN 'CLIENT_CONTACT' THEN resolved_client_id = app.contact_open_client_id()
      ELSE FALSE
    END;
    IF resource_was_found IS NOT TRUE THEN
      resource_was_found := FALSE;
      resolved_client_id := NULL;
    END IF;
  END IF;
END;
$function$;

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
    -- Auch ein Vorgang ohne aktuellen Zugriff der auslösenden Person: Die Meldung
    -- unterscheidet verborgen und unbekannt nicht.
    RAISE EXCEPTION 'Notification-Ressource nicht vorhanden oder ohne Zugriff (%:%)',
      p_resource_type, p_resource_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_client_id IS NOT NULL AND p_client_id IS DISTINCT FROM scope.resolved_client_id THEN
    RAISE EXCEPTION 'Notification.client_id widerspricht dem bekannten Fachobjekt'
      USING ERRCODE = 'foreign_key_violation';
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

-- Seite der Oberfläche p_bereich, die auch der Browser dort findet: Er liest Rückstriche als
-- Schrägstriche, verwirft Zeilenumbrüche und löst Punktsegmente auf, auch kodierte. Dasselbe
-- Muster steht in packages/db/src/interne-adresse.ts.
CREATE FUNCTION app.interne_adresse(p_bereich text, p_adresse text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_adresse ~ ('^/' || p_bereich
    || '(/(?!\.{1,2}([/?#]|$))(?![^?#]*%([01][0-9A-Fa-f]|2[5EFef]|5[Cc]|7[Ff]))[^/?#\\\x01-\x20\x7f]+)*'
    || '/?([?#][^\\\x01-\x20\x7f]*)?$');
$function$;
REVOKE ALL ON FUNCTION app.interne_adresse(text, text) FROM PUBLIC;
-- Prüfbedingungen laufen mit den Rechten dessen, der schreibt.
GRANT EXECUTE ON FUNCTION app.interne_adresse(text, text) TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.upsert_client_contact_notification(p_tenant_id uuid, p_client_id uuid, p_staff_id uuid, p_kind public.notification_kind, p_title text, p_body text, p_href text, p_resource_type text, p_resource_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  contact_client_id UUID;
  lock_key TEXT;
  scope RECORD;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
     OR app.current_tenant_id() IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'Nur ein tenantgebundener Portal-Kontakt darf Staff-Notifications erzeugen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT contact."client_id" INTO contact_client_id
    FROM public."client_contact" contact
   WHERE contact."id" = app.current_actor_id()
     AND contact."tenant_id" = p_tenant_id
     AND contact."active" = TRUE
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aktiver Portal-Kontakt nicht gefunden'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_client_id IS NOT NULL
     AND p_client_id IS DISTINCT FROM contact_client_id THEN
    RAISE EXCEPTION 'Notification-Mandant widerspricht dem Portal-Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Geschlossene Positivliste der heute clientseitig erzeugten Ereignisse. Vollmacht und
  -- Fragebogen melden app.poa_signing_notify und app.gwg_guest_notify_submission.
  -- Neue Portal-Producer müssen bewusst klassifiziert und getestet werden.
  IF NOT (
    (p_kind = 'APPOINTMENT_REQUESTED' AND p_resource_type = 'appointment_request')
    OR (
      p_kind = 'REQUEST_RESPONDED'
      AND p_resource_type IN ('request', 'form_submission')
    )
    OR (
      p_kind = 'CLIENT_MASTER_CHANGE_REQUEST'
      AND p_resource_type = 'client_master_change_request'
    )
  ) THEN
    RAISE EXCEPTION 'Nicht freigegebene Portal-Notification (%:%)',
      p_kind, p_resource_type
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Die Kanzlei öffnet die Adresse aus dem Hinweis: nur Seiten der eigenen Oberfläche.
  IF NOT app.interne_adresse('staff', p_href) THEN
    RAISE EXCEPTION 'Notification-Adresse gehört nicht zur Kanzleioberfläche'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO scope
    FROM app.notification_resource_scope(
      p_tenant_id,
      p_resource_type,
      p_resource_id
    );
  IF NOT scope.resource_is_known
     OR NOT scope.resource_was_found
     OR scope.resolved_client_id IS DISTINCT FROM contact_client_id THEN
    RAISE EXCEPTION 'Notification-Ressource gehört nicht zum Portal-Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_staff_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM public."staff_user" staff
     WHERE staff."id" = p_staff_id
       AND staff."tenant_id" = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'Notification-Empfänger gehört nicht zum Tenant-Scope'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  lock_key := 'notify:' || p_tenant_id::TEXT
    || ':' || COALESCE(p_staff_id::TEXT, '')
    || ':' || p_kind::TEXT
    || ':' || COALESCE(p_resource_type, '')
    || ':' || COALESCE(p_resource_id, '');
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(lock_key, 0)
  );

  -- Der Schlüssel beweist keine Provenienz. Eine gleichartige interne
  -- Staff-/System-Notification darf ein Portal-Kontakt deshalb weder ersetzen
  -- noch zeitlich aktualisieren. TRUE ist in beiden Zweigen konstant, damit
  -- die Funktion kein Existenz-Orakel für unsichtbare Hinweise bildet.
  IF EXISTS (
    SELECT 1
      FROM public."notification" notification
     WHERE notification."tenant_id" = p_tenant_id
       AND notification."client_id" = contact_client_id
       AND notification."staff_id" IS NOT DISTINCT FROM p_staff_id
       AND notification."kind" = p_kind
       AND notification."resource_type" IS NOT DISTINCT FROM p_resource_type
       AND notification."resource_id" IS NOT DISTINCT FROM p_resource_id
       AND notification."read_at" IS NULL
       -- Kanzleiweit und schon von jemandem gelesen: Das neue Ereignis braucht
       -- einen neuen Hinweis.
       AND NOT EXISTS (
         SELECT 1
           FROM public."notification_read" seen
          WHERE seen."notification_id" = notification."id"
       )
  ) THEN
    RETURN TRUE;
  END IF;

  INSERT INTO public."notification" (
    "tenant_id",
    "client_id",
    "staff_id",
    "kind",
    "title",
    "body",
    "href",
    "resource_type",
    "resource_id"
  ) VALUES (
    p_tenant_id,
    contact_client_id,
    p_staff_id,
    p_kind,
    p_title,
    p_body,
    p_href,
    p_resource_type,
    p_resource_id
  );
  RETURN TRUE;
END;
$function$;

DROP FUNCTION app.resolve_client_contact_notifications(uuid, text, text, timestamptz);
CREATE FUNCTION app.resolve_client_contact_notifications(p_tenant_id uuid, p_resource_type text, p_resource_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  contact_client_id UUID;
  resolved_count INTEGER;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
     OR app.current_tenant_id() IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'Nur ein tenantgebundener Portal-Kontakt darf diese Notification-Auflösung ausführen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Ein Kontakt erledigt nur den Hinweis zu einer zurückgezogenen Terminanfrage seines
  -- Mandanten. Offene Anfragen, Fristen-, Bescheid- und Rechnungswarnungen gehören der Kanzlei.
  IF p_resource_type IS DISTINCT FROM 'appointment_request' THEN
    RAISE EXCEPTION 'Nicht freigegebene Notification-Auflösung (%)', p_resource_type
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT contact."client_id" INTO contact_client_id
    FROM public."client_contact" contact
   WHERE contact."id" = app.current_actor_id()
     AND contact."tenant_id" = p_tenant_id
     AND contact."active" = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aktiver Portal-Kontakt nicht gefunden'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."appointment_request" request
     WHERE request."id" = p_resource_id
       AND request."tenant_id" = p_tenant_id
       AND request."client_id" = contact_client_id
       AND request."status" = 'CANCELLED'
  ) THEN
    RAISE EXCEPTION 'Keine zurückgezogene Terminanfrage des Portal-Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public."notification"
     SET "read_at" = now()
   WHERE "tenant_id" = p_tenant_id
     AND "client_id" = contact_client_id
     AND "resource_type" = p_resource_type
     AND "resource_id" = p_resource_id::text
     AND "read_at" IS NULL;
  GET DIAGNOSTICS resolved_count = ROW_COUNT;
  RETURN resolved_count;
END;
$function$;
REVOKE ALL ON FUNCTION app.resolve_client_contact_notifications(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_client_contact_notifications(uuid, text, uuid)
  TO taxtronik_app, taxtronik_owner;

-- Zuerst die handelnde Person (Leitung oder System), dann das Konto: Andere erfuhren aus der
-- Meldung sonst, ob es das Konto gibt.
CREATE OR REPLACE FUNCTION app.lock_staff_account_recovery(target_staff_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  target_tenant UUID := app.current_tenant_id();
BEGIN
  IF app.client_scope() IS DISTINCT FROM 'ALL' THEN
    RAISE EXCEPTION 'Staff-Recovery-Lock ist fuer diesen Akteur nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."staff_user" target
     WHERE target."id" = target_staff_user_id AND target."tenant_id" = target_tenant
  ) THEN
    RAISE EXCEPTION 'Staff-Recovery-Ziel ist fuer diesen Tenant nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'staff-hardware-auth:' || target_tenant::TEXT || ':' || target_staff_user_id::TEXT,
      0
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app.revoke_staff_webauthn_credentials_for_recovery(target_staff_user_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  target_tenant UUID;
  target_hardware_only_enabled_at TIMESTAMP(3);
  actor_type TEXT := app.current_actor_type();
  actor_staff_user_id UUID := app.current_actor_id();
  actor_is_active BOOLEAN := FALSE;
  actor_is_admin BOOLEAN := FALSE;
  actor_is_partner BOOLEAN := FALSE;
  target_is_admin BOOLEAN := FALSE;
  target_is_partner BOOLEAN := FALSE;
  revoked_count INTEGER := 0;
BEGIN
  IF app.client_scope() IS DISTINCT FROM 'ALL' THEN
    RAISE EXCEPTION 'Hardware-Recovery ist fuer diesen Akteur nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT target."tenant_id"
    INTO target_tenant
    FROM public."staff_user" target
   WHERE target."id" = target_staff_user_id;

  IF NOT FOUND OR target_tenant IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'Staff-Recovery-Ziel ist fuer diesen Tenant nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF actor_type = 'STAFF' THEN
    IF actor_staff_user_id IS NULL OR actor_staff_user_id = target_staff_user_id THEN
      RAISE EXCEPTION 'Der eigene Hardware-Zugang darf nicht administrativ wiederhergestellt werden.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- Actor und Ziel werden global in UUID-Reihenfolge gelockt. Dadurch sind
    -- parallele Recovery-Aufrufe untereinander deadlock-frei und Rollen- oder
    -- Kontostatusaenderungen an beiden Konten vollstaendig serialisiert.
    IF actor_staff_user_id::TEXT < target_staff_user_id::TEXT THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
          'staff-hardware-auth:' || target_tenant::TEXT || ':' || actor_staff_user_id::TEXT,
          0
        )
      );
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
          'staff-hardware-auth:' || target_tenant::TEXT || ':' || target_staff_user_id::TEXT,
          0
        )
      );
    ELSE
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
          'staff-hardware-auth:' || target_tenant::TEXT || ':' || target_staff_user_id::TEXT,
          0
        )
      );
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
          'staff-hardware-auth:' || target_tenant::TEXT || ':' || actor_staff_user_id::TEXT,
          0
        )
      );
    END IF;
  ELSIF actor_type = 'SYSTEM' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'staff-hardware-auth:' || target_tenant::TEXT || ':' || target_staff_user_id::TEXT,
        0
      )
    );
  ELSE
    RAISE EXCEPTION 'Hardware-Recovery ist fuer diesen Akteur nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Die Funktion ist absichtlich VOLATILE: Nach einem Warten auf den Lock
  -- erhalten diese Befehle unter READ COMMITTED einen frischen Snapshot und
  -- sehen zuvor committed Rollenwechsel am Ziel.
  SELECT target."hardware_only_enabled_at"
    INTO target_hardware_only_enabled_at
    FROM public."staff_user" target
   WHERE target."tenant_id" = target_tenant
     AND target."id" = target_staff_user_id;

  IF NOT FOUND OR target_hardware_only_enabled_at IS NULL THEN
    RAISE EXCEPTION 'Fuer dieses Konto ist kein Hardware-only-Zugang aktiv.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF actor_type = 'STAFF' THEN
    SELECT
      EXISTS (
        SELECT 1
          FROM public."staff_user" actor
         WHERE actor."tenant_id" = target_tenant
           AND actor."id" = actor_staff_user_id
           AND actor."active" = TRUE
      ),
      EXISTS (
        SELECT 1
          FROM public."staff_role" actor_role
         WHERE actor_role."staff_user_id" = actor_staff_user_id
           AND actor_role."role" = 'ADMIN'
      ),
      EXISTS (
        SELECT 1
          FROM public."staff_role" actor_role
         WHERE actor_role."staff_user_id" = actor_staff_user_id
           AND actor_role."role" = 'PARTNER'
      ),
      EXISTS (
        SELECT 1
          FROM public."staff_role" target_role
         WHERE target_role."staff_user_id" = target_staff_user_id
           AND target_role."role" = 'ADMIN'
      ),
      EXISTS (
        SELECT 1
          FROM public."staff_role" target_role
         WHERE target_role."staff_user_id" = target_staff_user_id
           AND target_role."role" = 'PARTNER'
      )
      INTO
        actor_is_active,
        actor_is_admin,
        actor_is_partner,
        target_is_admin,
        target_is_partner;

    IF NOT actor_is_active OR NOT (actor_is_admin OR actor_is_partner) THEN
      RAISE EXCEPTION 'Hardware-Recovery ist fuer diesen Akteur nicht zulaessig.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF target_is_admin OR (target_is_partner AND NOT actor_is_admin) THEN
      RAISE EXCEPTION 'Die Recovery-Hierarchie erlaubt diesen Hardware-Widerruf nicht.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  UPDATE public."staff_webauthn_credential" credential
     SET "revoked_at" = CURRENT_TIMESTAMP,
         "updated_at" = CURRENT_TIMESTAMP
   WHERE credential."tenant_id" = target_tenant
     AND credential."staff_user_id" = target_staff_user_id
     AND credential."revoked_at" IS NULL;

  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END;
$function$;

CREATE OR REPLACE FUNCTION app.revoke_staff_webauthn_credentials_for_security_reset(target_staff_user_id uuid, expected_actor_auth_revision integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  target_tenant UUID;
  actor_staff_user_id UUID := app.current_actor_id();
  actor_is_active BOOLEAN := FALSE;
  actor_is_admin BOOLEAN := FALSE;
  actor_is_partner BOOLEAN := FALSE;
  target_is_admin BOOLEAN := FALSE;
  target_is_partner BOOLEAN := FALSE;
  revoked_count INTEGER := 0;
BEGIN
  IF app.client_scope() IS DISTINCT FROM 'ALL' THEN
    RAISE EXCEPTION 'Staff-Sicherheitsreset ist fuer diesen Akteur nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT target."tenant_id"
    INTO target_tenant
    FROM public."staff_user" target
   WHERE target."id" = target_staff_user_id;

  IF NOT FOUND OR target_tenant IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'Staff-Sicherheitsreset-Ziel ist fuer diesen Tenant nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF app.current_actor_type() IS DISTINCT FROM 'STAFF'
     OR actor_staff_user_id IS NULL
     OR actor_staff_user_id = target_staff_user_id
  THEN
    RAISE EXCEPTION 'Staff-Sicherheitsreset ist fuer diesen Akteur nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF actor_staff_user_id::TEXT < target_staff_user_id::TEXT THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'staff-hardware-auth:' || target_tenant::TEXT || ':' || actor_staff_user_id::TEXT,
        0
      )
    );
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'staff-hardware-auth:' || target_tenant::TEXT || ':' || target_staff_user_id::TEXT,
        0
      )
    );
  ELSE
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'staff-hardware-auth:' || target_tenant::TEXT || ':' || target_staff_user_id::TEXT,
        0
      )
    );
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'staff-hardware-auth:' || target_tenant::TEXT || ':' || actor_staff_user_id::TEXT,
        0
      )
    );
  END IF;

  SELECT
    EXISTS (
      SELECT 1 FROM public."staff_user" actor
       WHERE actor."tenant_id" = target_tenant
         AND actor."id" = actor_staff_user_id
         AND actor."active" = TRUE
         AND actor."auth_revision" = expected_actor_auth_revision
    ),
    EXISTS (
      SELECT 1 FROM public."staff_role" actor_role
       WHERE actor_role."staff_user_id" = actor_staff_user_id
         AND actor_role."role"::TEXT = 'ADMIN'
    ),
    EXISTS (
      SELECT 1 FROM public."staff_role" actor_role
       WHERE actor_role."staff_user_id" = actor_staff_user_id
         AND actor_role."role"::TEXT = 'PARTNER'
    ),
    EXISTS (
      SELECT 1 FROM public."staff_role" target_role
       WHERE target_role."staff_user_id" = target_staff_user_id
         AND target_role."role"::TEXT = 'ADMIN'
    ),
    EXISTS (
      SELECT 1 FROM public."staff_role" target_role
       WHERE target_role."staff_user_id" = target_staff_user_id
         AND target_role."role"::TEXT = 'PARTNER'
    )
    INTO actor_is_active, actor_is_admin, actor_is_partner, target_is_admin, target_is_partner;

  IF NOT EXISTS (
    SELECT 1 FROM public."staff_user" target
     WHERE target."tenant_id" = target_tenant
       AND target."id" = target_staff_user_id
  ) OR NOT actor_is_active OR NOT (actor_is_admin OR actor_is_partner) THEN
    RAISE EXCEPTION 'Staff-Sicherheitsreset ist fuer diesen Akteur nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF target_is_admin OR (target_is_partner AND NOT actor_is_admin) THEN
    RAISE EXCEPTION 'Die Recovery-Hierarchie erlaubt diesen Sicherheitsreset nicht.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public."staff_webauthn_credential" credential
     SET "revoked_at" = CURRENT_TIMESTAMP,
         "updated_at" = CURRENT_TIMESTAMP
   WHERE credential."tenant_id" = target_tenant
     AND credential."staff_user_id" = target_staff_user_id
     AND credential."revoked_at" IS NULL;

  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END;
$function$;

DO $temp$
BEGIN
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
END
$temp$;

COMMIT;
