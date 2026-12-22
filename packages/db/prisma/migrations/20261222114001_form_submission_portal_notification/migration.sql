-- ACCESS-NOTIFICATION-RECIPIENT-001 / REQ-LIFECYCLE-001 / ACCESS-TENANT-RLS-001.
--
-- Ein direkt zugewiesenes Formular hat keine Anforderung. Seine Abgabe im Portal
-- blieb deshalb ohne Hinweis an die Kanzlei: form_submission war weder als
-- Notification-Ressource bekannt noch in der Positivliste der Portal-Ereignisse.
--
-- Neu ist genau dieser Ressourcentyp in der Ableitung des Mandanten (Trigger und
-- Leseprüfung) sowie das Paar REQUEST_RESPONDED/form_submission. Formulare zu
-- einer Anforderung melden weiterhin die Anforderung. Alle übrigen Zweige,
-- Prüfungen, Rechte und Eigentümer bleiben unverändert.
BEGIN;

CREATE OR REPLACE FUNCTION app.notification_derive_client_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  resource_was_found BOOLEAN := FALSE;
  expected_client_id UUID;
  staff_tenant_id UUID;
  resource_uuid UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."client_id" IS DISTINCT FROM OLD."client_id"
    OR NEW."staff_id" IS DISTINCT FROM OLD."staff_id"
    OR NEW."resource_type" IS DISTINCT FROM OLD."resource_type"
    OR NEW."resource_id" IS DISTINCT FROM OLD."resource_id"
  ) THEN
    RAISE EXCEPTION 'Notification-Scope und Ressourcenlink sind unveränderlich'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW."resource_type" IS NULL AND NEW."resource_id" IS NULL THEN
    resource_was_found := TRUE;
  ELSIF NEW."resource_type" IS NULL THEN
    RAISE EXCEPTION 'Notification-Ressourcenlink ist nur halb gesetzt'
      USING ERRCODE = 'invalid_parameter_value';
  ELSE
  resource_uuid := app.canonical_uuid_or_null(NEW."resource_id");
  CASE NEW."resource_type"
    WHEN 'tax_notice' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."tax_notice" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'client_reminder' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."client_reminder" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'pending_binder' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."pending_binder" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'tax_deadline' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."tax_deadline" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'request' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."request" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'form_submission' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."form_submission" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'invoice' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."invoice" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'gwg_check' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."gwg_check" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'power_of_attorney' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."power_of_attorney" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'phone_note' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."phone_note" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'client' THEN
      SELECT source."id" INTO expected_client_id
        FROM public."client" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'document' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."document" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'appointment' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."appointment" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'appointment_request' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."appointment_request" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'client_master_change_request' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."client_master_change_request" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'client_contact' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."client_contact" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'client_consent' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."client_consent" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'client_reminder_note' THEN
      SELECT reminder."client_id" INTO expected_client_id
        FROM public."client_reminder_note" note
        JOIN public."client_reminder" reminder
          ON reminder."id" = note."reminder_id"
         AND reminder."tenant_id" = note."tenant_id"
       WHERE note."tenant_id" = NEW."tenant_id"
         AND note."id" = resource_uuid
       FOR KEY SHARE OF note, reminder;
    WHEN 'gwg_onboarding_invite' THEN
      SELECT source."client_id" INTO expected_client_id
        FROM public."gwg_onboarding_invite" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'gwg_id_document' THEN
      SELECT check_row."client_id" INTO expected_client_id
        FROM public."gwg_id_document" id_document
        JOIN public."gwg_check" check_row
          ON check_row."id" = id_document."gwg_check_id"
       WHERE check_row."tenant_id" = NEW."tenant_id"
         AND id_document."id" = resource_uuid
       FOR KEY SHARE OF id_document, check_row;
    WHEN 'risk_marking' THEN
      SELECT analysis."client_id" INTO expected_client_id
        FROM public."risk_marking" marking
        JOIN public."risk_analysis" analysis
          ON analysis."id" = marking."analysis_id"
         AND analysis."tenant_id" = marking."tenant_id"
       WHERE marking."tenant_id" = NEW."tenant_id"
         AND marking."id" = resource_uuid
       FOR KEY SHARE OF marking, analysis;
    WHEN 'risk_research_result' THEN
      SELECT COALESCE(request_analysis."client_id", marking_analysis."client_id", shelf."client_id")
        INTO expected_client_id
        FROM public."risk_research_result" result
        LEFT JOIN public."risk_research_request" research_request
          ON research_request."id" = result."research_request_id"
         AND research_request."tenant_id" = result."tenant_id"
        LEFT JOIN public."risk_analysis" request_analysis
          ON request_analysis."id" = research_request."analysis_id"
         AND request_analysis."tenant_id" = result."tenant_id"
        LEFT JOIN public."risk_marking" marking
          ON marking."id" = result."marking_id"
         AND marking."tenant_id" = result."tenant_id"
        LEFT JOIN public."risk_analysis" marking_analysis
          ON marking_analysis."id" = marking."analysis_id"
         AND marking_analysis."tenant_id" = result."tenant_id"
        LEFT JOIN public."document" shelf
          ON shelf."id" = result."shelf_document_id"
         AND shelf."tenant_id" = result."tenant_id"
       WHERE result."tenant_id" = NEW."tenant_id"
         AND result."id" = resource_uuid
       FOR KEY SHARE OF result;
    WHEN 'vacation_request' THEN
      SELECT NULL::UUID INTO expected_client_id
        FROM public."vacation_request" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'absence' THEN
      SELECT NULL::UUID INTO expected_client_id
        FROM public."absence" source
       WHERE source."tenant_id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'tenant' THEN
      SELECT NULL::UUID INTO expected_client_id
        FROM public."tenant" source
       WHERE source."id" = NEW."tenant_id"
         AND source."id" = resource_uuid
       FOR KEY SHARE;
    WHEN 'audit_log', 'backup_drill', 'mail', 'staff_user', 'tax_news_item' THEN
      resource_was_found := TRUE;
    ELSE
      RAISE EXCEPTION 'Unklassifizierter Notification-Ressourcentyp: %',
        NEW."resource_type"
        USING ERRCODE = 'invalid_parameter_value';
  END CASE;
  END IF;

  IF NOT resource_was_found THEN
    resource_was_found := FOUND;
  END IF;
  IF NOT resource_was_found THEN
    RAISE EXCEPTION 'Bekannte Notification-Ressource existiert nicht im Tenant-Scope (%:%)',
      NEW."resource_type", NEW."resource_id"
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW."client_id" IS NOT NULL
     AND NEW."client_id" IS DISTINCT FROM expected_client_id THEN
    RAISE EXCEPTION 'Notification.client_id widerspricht dem bekannten Fachobjekt'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  NEW."client_id" := expected_client_id;

  IF NEW."staff_id" IS NOT NULL THEN
    SELECT staff."tenant_id" INTO staff_tenant_id
      FROM public."staff_user" staff
     WHERE staff."id" = NEW."staff_id"
     FOR KEY SHARE;
    IF NOT FOUND OR staff_tenant_id IS DISTINCT FROM NEW."tenant_id" THEN
      RAISE EXCEPTION 'Notification.staff_id gehört nicht zum Tenant-Scope'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.notification_resource_scope(p_tenant_id uuid, p_resource_type text, p_resource_id text, OUT resource_is_known boolean, OUT resource_was_found boolean, OUT resolved_client_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_resource_uuid UUID;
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

  v_resource_uuid := app.canonical_uuid_or_null(p_resource_id);

  CASE p_resource_type
    WHEN 'tax_notice' THEN
      SELECT source.client_id INTO resolved_client_id
        FROM public.tax_notice source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'client_reminder' THEN
      SELECT source.client_id INTO resolved_client_id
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
      SELECT reminder.client_id INTO resolved_client_id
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
      SELECT NULL::UUID INTO resolved_client_id
        FROM public.vacation_request source
       WHERE source.tenant_id = p_tenant_id
         AND source.id = v_resource_uuid;
    WHEN 'absence' THEN
      SELECT NULL::UUID INTO resolved_client_id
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
END;
$function$;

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

  -- active steuert den Portalzugang. Die Vollmacht wird ohne Portalsitzung über
  -- Signaturlink und Code bestätigt; ihr Hinweis verlangt weiter unten stattdessen
  -- die eigene, soeben unterschriebene Vollmacht.
  SELECT contact."client_id" INTO contact_client_id
    FROM public."client_contact" contact
   WHERE contact."id" = app.current_actor_id()
     AND contact."tenant_id" = p_tenant_id
     AND (contact."active" = TRUE OR p_kind = 'POA_SIGNED')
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

  -- Geschlossene Positivliste der heute clientseitig erzeugten Ereignisse.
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
    OR (
      p_kind = 'GWG_ONBOARDING_SUBMITTED'
      AND p_resource_type = 'gwg_onboarding_invite'
    )
    OR (p_kind = 'POA_SIGNED' AND p_resource_type = 'power_of_attorney')
  ) THEN
    RAISE EXCEPTION 'Nicht freigegebene Portal-Notification (%:%)',
      p_kind, p_resource_type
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

  -- Nur die unterzeichnende Person meldet die eigene, in dieser Transaktion oder
  -- zuvor abgeschlossene Vollmacht, und nur an die Person, die sie angelegt hat.
  IF p_kind = 'POA_SIGNED' AND NOT EXISTS (
    SELECT 1
      FROM public."power_of_attorney" poa
     WHERE poa."tenant_id" = p_tenant_id
       AND poa."id" = app.canonical_uuid_or_null(p_resource_id)
       AND poa."signer_contact_id" = app.current_actor_id()
       AND poa."status" = 'SIGNED'
       AND poa."created_by_staff" IS NOT DISTINCT FROM p_staff_id
  ) THEN
    RAISE EXCEPTION 'Signaturhinweis nur zur eigenen unterschriebenen Vollmacht'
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

COMMIT;
