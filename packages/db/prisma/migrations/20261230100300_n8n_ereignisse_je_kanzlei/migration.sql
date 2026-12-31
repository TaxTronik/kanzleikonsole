-- ACCESS-TENANT-RLS-001: Ereignisse an n8n gehören immer zu einer Kanzlei.
--
-- Der Webprozess schreibt sie jetzt mit der App-Rolle im Kontext der Kanzlei. Zwei Dinge
-- standen dem entgegen: Ereignisse ohne Kanzlei, die seit der Umstellung des
-- Verbindungstests auf gespeicherte Routen niemand mehr anlegt, und der über alle Kanzleien
-- eindeutige Schlüssel gegen Doppelzustellung. Träfe er auf die Zeile einer fremden Kanzlei,
-- wäre sie unter der Policy unsichtbar und das Ereignis verloren.
BEGIN;

-- Alte Verbindungstests; ihre Zustellungen hängen mit ON DELETE CASCADE daran.
DELETE FROM public.n8n_outbox WHERE tenant_id IS NULL;
DELETE FROM public.n8n_delivery WHERE tenant_id IS NULL;
ALTER TABLE public.n8n_outbox ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.n8n_delivery ALTER COLUMN tenant_id SET NOT NULL;

DROP INDEX public.n8n_outbox_dedupe_key_uq;
CREATE UNIQUE INDEX n8n_outbox_tenant_dedupe_key_uq
  ON public.n8n_outbox (tenant_id, dedupe_key);
-- Vom neuen Index vollständig gedeckt.
DROP INDEX public.n8n_outbox_tenant_id_idx;

GRANT INSERT ON public.n8n_outbox TO taxtronik_app;

COMMIT;
