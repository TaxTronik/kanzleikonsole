-- Zählungen offener Anforderungen und Telefonzettel (Startseite) allein aus dem Index.
--
-- Die Policies fragen je Zeile nach client_id. Den kannten die beiden Indizes nicht, darum las
-- jede Zählung die Tabelle mit. Die neuen Indizes beginnen mit denselben Spalten und ersetzen
-- die alten.
BEGIN;

CREATE INDEX request_tenant_id_status_client_id_idx
  ON public.request (tenant_id, status, client_id);
DROP INDEX public.request_tenant_id_status_idx;

CREATE INDEX phone_note_tenant_id_done_at_client_id_idx
  ON public.phone_note (tenant_id, done_at, client_id);
DROP INDEX public.phone_note_tenant_done_idx;

COMMIT;
