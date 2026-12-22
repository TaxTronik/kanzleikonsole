-- PORTAL-INBOX-SUBMISSION-001 / ACCESS-TENANT-RLS-001 / ACCESS-STAFF-PERMISSION-001.
--
-- 1. app.portal_inbox_lock_contact_thread: Zeilensperre für die Mandantenantwort.
--    Unter RLS liefert SELECT ... FOR UPDATE nur Zeilen, die der Akteur auch
--    ändern darf. Portal-Kontakte haben auf portal_inbox_thread bewusst keine
--    UPDATE-Policy, deshalb fand addPortalInboxMessageTx nie einen Verlauf und
--    jede Antwort endete mit "Verlauf nicht gefunden". Die Funktion sperrt genau
--    eine Zeile des eigenen Mandanten, ändert nichts und gibt nur zurück, ob es
--    sie gibt. Sie sperrt wie die Kanzleiwege (FOR UPDATE), damit Antworten und
--    Erledigen einander weiter ausschließen.
--
-- 2. app.portal_inbox_thread_guard_v2: Bearbeitung und Abschluss prüft der
--    Trigger nur noch, wenn sie neu gesetzt werden. Bisher scheiterte jede
--    Änderung an einem Verlauf, dessen zugewiesene Person inzwischen deaktiviert
--    war oder das Postfachrecht verloren hatte: Antworten, Erledigen und Wieder-
--    öffnen waren für alle anderen blockiert. Neue Zuordnungen bleiben streng.
--
-- 3. app.portal_inbox_release_stale_assignments: gibt offene Verläufe, deren
--    zugewiesene Person keinen Zugriff mehr hat, in den Teamkorb zurück und
--    liefert sie für den Audit-Eintrag, höchstens p_limit je Aufruf (je Verlauf
--    folgt ein Eintrag in die Audit-Kette). Aufrufer: Benutzerverwaltung
--    (Deaktivieren, Rollen- und Rechteentzug) und der Aufräumjob im
--    SYSTEM-Kontext (Altbestand, Vertraulichkeit, geänderte Zuständigkeiten).
--    Entfernt nur Zuordnungen, die der Trigger ohnehin nicht zulassen würde;
--    im Kanzleikontext nur für ADMIN/PARTNER.
--
-- SECURITY DEFINER mit row_security = off wie die übrigen Postfachfunktionen;
-- der Tenant kommt immer aus dem Kontext. EXECUTE erhalten die App-Rolle und wie
-- bei allen App-Funktionen taxtronik_owner (Parität, 20261006160000).
BEGIN;

CREATE OR REPLACE FUNCTION app.portal_inbox_lock_contact_thread(p_tenant_id uuid, p_client_id uuid, p_thread_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF app.portal_inbox_contact_access(p_tenant_id, p_client_id) IS NOT TRUE THEN
    RETURN FALSE;
  END IF;
  PERFORM 1
    FROM public.portal_inbox_thread thread
   WHERE thread.id = p_thread_id
     AND thread.tenant_id = p_tenant_id
     AND thread.client_id = p_client_id
   FOR UPDATE;
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION app.portal_inbox_lock_contact_thread(UUID, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_inbox_lock_contact_thread(UUID, UUID, UUID) TO taxtronik_app;
GRANT EXECUTE ON FUNCTION app.portal_inbox_lock_contact_thread(UUID, UUID, UUID) TO taxtronik_owner;

CREATE OR REPLACE FUNCTION app.portal_inbox_thread_guard_v2()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  portal_assignment_refresh BOOLEAN := FALSE;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.client client
    WHERE client.id = NEW.client_id
      AND client.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Portal-Inbox-Mandant gehört nicht zum Tenant-Scope'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.client_contact contact
    WHERE contact.id = NEW.created_by_contact_id
      AND contact.tenant_id = NEW.tenant_id
      AND contact.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'Thread-Ersteller gehört nicht zum Mandanten';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF app.current_actor_type() = 'CLIENT_CONTACT' THEN
      IF NEW.created_by_contact_id IS DISTINCT FROM app.current_actor_id()
         OR NEW.status <> 'OPEN'
         OR NEW.attention <> 'STAFF'
         OR NEW.resolved_at IS NOT NULL
         OR NEW.resolved_by_staff_id IS NOT NULL THEN
        RAISE EXCEPTION 'Portal-Kontakt darf nur einen eigenen offenen Thread erzeugen';
      END IF;
      NEW.assigned_staff_id := app.portal_inbox_unique_assignee(
        NEW.tenant_id,
        NEW.client_id
      );
    ELSIF app.current_actor_type() = 'STAFF' THEN
      RAISE EXCEPTION 'Neue Portal-Inbox-Threads werden mandantenseitig initiiert';
    END IF;
  ELSE
    IF ROW(NEW.id, NEW.tenant_id, NEW.client_id, NEW.created_by_contact_id, NEW.created_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.tenant_id, OLD.client_id, OLD.created_by_contact_id, OLD.created_at) THEN
      RAISE EXCEPTION 'Portal-Inbox-Thread-Scope ist unveränderlich';
    END IF;
    IF NEW.last_message_at < OLD.last_message_at THEN
      RAISE EXCEPTION 'Thread-Zeit darf nicht zurückgesetzt werden';
    END IF;

    IF app.current_actor_type() = 'CLIENT_CONTACT'
       AND OLD.assigned_staff_id IS NOT NULL
       AND NOT app.portal_inbox_staff_recipient_access(
         OLD.tenant_id,
         OLD.assigned_staff_id,
         OLD.client_id
       ) THEN
      NEW.assigned_staff_id := app.portal_inbox_unique_assignee(
        NEW.tenant_id,
        NEW.client_id
      );
      portal_assignment_refresh := TRUE;
    END IF;

    IF app.current_actor_type() = 'CLIENT_CONTACT' AND (
      ROW(NEW.subject, NEW.topic, NEW.status,
          NEW.resolved_at, NEW.resolved_by_staff_id)
      IS DISTINCT FROM
      ROW(OLD.subject, OLD.topic, OLD.status,
          OLD.resolved_at, OLD.resolved_by_staff_id)
      OR (
        NEW.assigned_staff_id IS DISTINCT FROM OLD.assigned_staff_id
        AND NOT portal_assignment_refresh
      )
      OR NEW.attention <> 'STAFF'
    ) THEN
      RAISE EXCEPTION 'Portal-Kontakt darf Thread-Metadaten nicht umdeuten';
    END IF;
    IF app.current_actor_type() = 'STAFF'
       AND NOT app.portal_inbox_staff_access(NEW.tenant_id, NEW.client_id) THEN
      RAISE EXCEPTION 'Portal-Inbox-Recht und Mandantenzugriff erforderlich';
    END IF;
    IF app.current_actor_type() = 'STAFF'
       AND NEW.status = 'RESOLVED'
       AND OLD.status <> 'RESOLVED'
       AND NEW.resolved_by_staff_id IS DISTINCT FROM app.current_actor_id() THEN
      RAISE EXCEPTION 'Thread-Abschluss muss dem handelnden Staff zugeordnet sein';
    END IF;
  END IF;

  -- Geprüft wird nur eine neue Zuordnung. Eine unveränderte darf veraltet sein
  -- (Konto deaktiviert, Recht oder Mandantenzugriff entzogen); sonst könnte
  -- niemand mehr antworten, erledigen oder wieder öffnen.
  IF NEW.assigned_staff_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.assigned_staff_id IS DISTINCT FROM OLD.assigned_staff_id)
     AND NOT app.portal_inbox_staff_recipient_access(
       NEW.tenant_id,
       NEW.assigned_staff_id,
       NEW.client_id
     ) THEN
    RAISE EXCEPTION 'Thread-Zuweisung vermittelt keinen Inbox-/Mandantenzugriff';
  END IF;
  IF NEW.resolved_by_staff_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.resolved_by_staff_id IS DISTINCT FROM OLD.resolved_by_staff_id)
     AND NOT app.portal_inbox_staff_recipient_access(
       NEW.tenant_id,
       NEW.resolved_by_staff_id,
       NEW.client_id
     ) THEN
    RAISE EXCEPTION 'Thread-Abschluss gehört nicht zu berechtigtem Staff';
  END IF;

  RETURN NEW;
END;
$function$;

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

REVOKE ALL ON FUNCTION app.portal_inbox_release_stale_assignments(UUID, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_inbox_release_stale_assignments(UUID, INTEGER) TO taxtronik_app;
GRANT EXECUTE ON FUNCTION app.portal_inbox_release_stale_assignments(UUID, INTEGER) TO taxtronik_owner;

COMMIT;
