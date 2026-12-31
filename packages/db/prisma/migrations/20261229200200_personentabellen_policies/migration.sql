-- ACCESS-TENANT-RLS-001 / ABSENCE-CALENDAR-001: Tabellen einer einzelnen Person.
--
-- Abwesenheiten, Urlaubsanträge, Notizen, Merkliste und Nachrichtenfeeds gehören einer
-- Person. Bisher las und änderte sie jeder mit dem Kontext der Kanzlei, auch Kontakte.
-- Kalender und Vertretung lesen Fehlzeiten über app.team_absences(), ohne Art und Grund.
--
-- app.client_scope() IS NOT NULL schließt Kontakte, Prüferkonten und gesperrte Konten
-- aus; ein Systemprozess hat keine Person und trifft daher keine Zeile.
--
-- Rücknahme: packages/db/prisma/rollback/20261229200000_personal_und_kanzlei.sql.
BEGIN;

-- Art und Grund sieht außer der Person nur, wer über Abwesenheiten entscheidet.
DROP POLICY absence_isolation ON public.absence;
CREATE POLICY absence_select ON public.absence FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND (staff_id = (SELECT app.current_actor_id())
      OR (SELECT app.staff_has_permission('ABSENCE_DECIDE')))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY absence_insert ON public.absence FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY absence_update ON public.absence FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY absence_delete ON public.absence FOR DELETE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Den eigenen Antrag stellt und storniert die Person; entscheiden muss eine andere mit
-- ABSENCE_DECIDE (Vier-Augen-Prinzip).
DROP POLICY vacation_request_isolation ON public.vacation_request;
CREATE POLICY vacation_request_select ON public.vacation_request FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND (staff_id = (SELECT app.current_actor_id())
      OR (SELECT app.staff_has_permission('ABSENCE_DECIDE')))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY vacation_request_insert ON public.vacation_request FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND status = 'PENDING'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY vacation_request_update ON public.vacation_request FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND (staff_id = (SELECT app.current_actor_id())
      OR (SELECT app.staff_has_permission('ABSENCE_DECIDE')))
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND CASE WHEN staff_id = (SELECT app.current_actor_id()) THEN status = 'CANCELLED'
      ELSE (SELECT app.staff_has_permission('ABSENCE_DECIDE')) END
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY staff_bookmark_isolation ON public.staff_bookmark
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY staff_note_isolation ON public.staff_note
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Die Leitung legt neuen Personen Startfeeds an; der Worker liest, wer benachrichtigt wird.
DROP POLICY rss_feed_isolation ON public.rss_feed;
CREATE POLICY rss_feed_select ON public.rss_feed FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND (staff_id = (SELECT app.current_actor_id())
      OR (SELECT app.current_actor_type()) = 'SYSTEM')
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY rss_feed_insert ON public.rss_feed FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND (staff_id = (SELECT app.current_actor_id())
      OR ((SELECT app.client_scope()) = 'ALL' AND (SELECT app.current_actor_type()) = 'STAFF'))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY rss_feed_update ON public.rss_feed FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY rss_feed_delete ON public.rss_feed FOR DELETE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND staff_id = (SELECT app.current_actor_id())
    AND tenant_id = (SELECT app.current_tenant_id()));

COMMIT;
