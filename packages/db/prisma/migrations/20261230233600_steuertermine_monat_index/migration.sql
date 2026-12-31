-- Monatsansicht der Steuertermine allein aus dem Index.
--
-- Sie gruppiert die Termine eines Monats nach Tag, Status, Art und Zeitraum; die Policy fragt
-- dazu nach client_id. Alles steht jetzt im Index, der mit denselben Spalten beginnt wie der
-- bisherige und ihn ersetzt.
BEGIN;

CREATE INDEX tax_deadline_monat_idx
  ON public.tax_deadline (tenant_id, due_date, status, kind, period, client_id);
DROP INDEX public.tax_deadline_tenant_id_due_date_idx;

COMMIT;
