-- ACCESS-CLIENT-MODE-001 / ACCESS-TENANT-RLS-001: eigene Mandanten als Menge auch für
-- Zuständigkeiten und Anlagen der Mandantenpost, siehe 20261230233200.
--
-- Beide werden über viele Mandanten hinweg gelesen: die Zuständigkeiten für die Liste der
-- eigenen Mandanten vor jeder Übersicht (bei 400 eigenen 13,7 ms statt 2,2 ms für die ganze
-- Tabelle), die Anlagen für die Übersicht der Mandantenpost (8,1 ms statt 2,1 ms). Wer welche
-- Zeile sieht, bleibt gleich; schreibende Policies ändern sich nicht.
--
-- Rücknahme: packages/db/prisma/rollback/20261230233400_zustaendigkeit_anlage_als_menge.sql.
BEGIN;

ALTER POLICY client_responsibility_staff_system_select ON public.client_responsibility
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

ALTER POLICY portal_inbox_attachment_staff_select ON public.portal_inbox_attachment
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text)) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id IN (SELECT app.own_client_id_set()))
    ELSE false
END));

COMMIT;
