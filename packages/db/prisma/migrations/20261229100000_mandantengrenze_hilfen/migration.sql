-- ACCESS-TENANT-RLS-001 / ACCESS-CLIENT-MODE-001 / REMINDER-TICKET-001.
--
-- Was die Policies der folgenden Migrationen brauchen:
--   1. app.own_internal_reminder_ids(): zugewiesene interne Aufgaben. Die Policy der
--      Zuweisungen liest die Aufgabe; fragte die Aufgabe ihrerseits die Zuweisungen ab,
--      endete jede Abfrage in einer Rekursion.
--   2. app.guard_client_contact_self_update(): Kontakte ändern im eigenen Profil nur
--      Benachrichtigungen und Darstellung. Policies kennen keine Spalten.
--   3. app.risk_research_result_visible_to_staff() entscheidet für eine andere Person, wer
--      eine Meldung sieht. Mit Aufruferrecht hinge das Ergebnis daran, wer sie auslöst.
BEGIN;

CREATE FUNCTION app.own_internal_reminder_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT ARRAY(
    SELECT reminder.id
      FROM public.staff_user staff
      JOIN public.client_reminder_assignee assignee ON assignee.staff_id = staff.id
      JOIN public.client_reminder reminder
        ON reminder.id = assignee.reminder_id
       AND reminder.tenant_id = staff.tenant_id
     WHERE app.current_actor_type() = 'STAFF'
       AND staff.id = app.current_actor_id()
       AND staff.tenant_id = app.current_tenant_id()
       AND staff.active
       AND staff.account_kind = 'STAFF'
       AND reminder.client_id IS NULL
  )
$function$;
REVOKE EXECUTE ON FUNCTION app.own_internal_reminder_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.own_internal_reminder_ids() TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.guard_client_contact_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  gesperrt text[];
BEGIN
  -- Funktionen mit Eigentümerrecht (Profilwechsel) prüfen selbst und ändern last_login_at.
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
     OR NOT row_security_active('public.client_contact'::regclass) THEN
    RETURN NEW;
  END IF;
  gesperrt := app.festschreibung_abweichungen(to_jsonb(OLD), to_jsonb(NEW), ARRAY[
    'notifications_enabled', 'accessible_display', 'accessible_display_font_size',
    'accessible_display_spacing', 'accessible_display_contrast',
    'accessible_display_reduce_motion', 'updated_at'
  ]);
  IF cardinality(gesperrt) > 0 THEN
    RAISE EXCEPTION 'Kontakte ändern im eigenen Profil nur Benachrichtigungen und Darstellung (gesperrt: %)',
      array_to_string(gesperrt, ', ')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION app.guard_client_contact_self_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_client_contact_self_update() TO taxtronik_app, taxtronik_owner;

CREATE TRIGGER client_contact_self_update
  BEFORE UPDATE ON public.client_contact
  FOR EACH ROW EXECUTE FUNCTION app.guard_client_contact_self_update();

CREATE OR REPLACE FUNCTION app.risk_research_result_visible_to_staff(p_tenant_id uuid, p_result_id text, p_staff_id uuid, p_viewer_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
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
          -- Sonst wie die Policy der Analyse; ohne Mandant führt sie die Leitung. Nur ein
          -- kanzleiweiter Hinweis des Systems hat keine lesende Person.
          OR (p_viewer_id IS NULL OR (
            app.notification_recipient_has_access(a.tenant_id, p_viewer_id, a.client_id)
            AND (a.client_id IS NOT NULL OR EXISTS (
              SELECT 1 FROM public.staff_role sr
               WHERE sr.staff_user_id = p_viewer_id AND sr.role IN ('ADMIN', 'PARTNER')))
          )) AND (a.vertraulich = FALSE OR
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
          )))
        )
    )
$function$;

COMMIT;
