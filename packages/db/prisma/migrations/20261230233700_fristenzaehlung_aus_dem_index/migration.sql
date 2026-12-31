-- Fristenkontrollbuch zählt offene Steuertermine und Anforderungen allein aus dem Index.
--
-- Die Teilindizes enthalten nur Zeilen ohne vollständigen Abschlussnachweis. Die Policies
-- fragen je Zeile nach client_id; ohne diese Spalte las jede Zählung die Tabelle mit. Namen und
-- Bedingung bleiben. Bei client_reminder nennt schon die Abfrage weitere Spalten.
BEGIN;

DROP INDEX public.tax_deadline_unerledigt_idx;
CREATE INDEX tax_deadline_unerledigt_idx
  ON public.tax_deadline (tenant_id, due_date, client_id)
  WHERE completed_at IS NULL OR completed_by_staff IS NULL;

DROP INDEX public.request_unerledigt_idx;
CREATE INDEX request_unerledigt_idx
  ON public.request (tenant_id, due_at, client_id)
  WHERE closed_at IS NULL OR closed_by_staff IS NULL;

COMMIT;
