-- ACCESS-TENANT-RLS-001 / AUDIT-HASH-CHAIN-001: Wer das Protokoll liest.
--
-- Anlegen kann jeder Akteur, sonst bliebe ein Vorgang ohne Nachweis. Lesen durfte bisher
-- jeder mit dem Kontext der Kanzlei, auch Kontakte im Portal. Jetzt liest das Personal das
-- Protokoll der Kanzlei; Mandantenakte, Vorgangsverlauf und Aktivitäten bleiben dadurch
-- vollständig. Kontakte und Prüferkonten lesen und schreiben nur Einträge unter der
-- eigenen Kennung. Lesen müssen sie diese, weil INSERT … RETURNING die Zeile zurückgibt.
--
-- Rücknahme: packages/db/prisma/rollback/20261229200000_personal_und_kanzlei.sql.
BEGIN;

ALTER POLICY audit_log_isolation ON public.audit_log
  USING (tenant_id = (SELECT app.current_tenant_id())
    AND CASE WHEN (SELECT app.client_scope()) IS NOT NULL THEN true
      ELSE actor_id = (SELECT app.current_actor_id())
        AND actor_type::text = (SELECT app.current_actor_type()) END)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND CASE WHEN (SELECT app.client_scope()) IS NOT NULL THEN true
      ELSE actor_id = (SELECT app.current_actor_id())
        AND actor_type::text = (SELECT app.current_actor_type()) END);

COMMIT;
