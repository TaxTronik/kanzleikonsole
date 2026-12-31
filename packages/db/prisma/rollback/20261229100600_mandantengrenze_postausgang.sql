-- Rücknahme von Migration 20261229100600_mandantengrenze_postausgang: stellt die Policies
-- auf den Stand davor. Daten, Funktionen und Trigger bleiben unberührt.
-- Anwendung: docs/operations/disaster-recovery.md, Abschnitt 9.3.
BEGIN;

-- mail_outbox
DROP POLICY mail_outbox_staff_system ON public.mail_outbox;
CREATE POLICY mail_outbox_isolation ON public.mail_outbox
  AS PERMISSIVE
  FOR ALL
  USING ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)))
  WITH CHECK ((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)));

COMMIT;
