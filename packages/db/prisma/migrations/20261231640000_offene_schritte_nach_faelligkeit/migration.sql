-- Die Vorgangsliste zählt überfällige offene Schritte über alle Vorgänge. Seit die Zugriffsregeln
-- den Umfang je Person prüfen, sucht PostgreSQL dafür die Schritte jedes aktiven Vorgangs einzeln
-- (1.003 Vorgänge: 8.000 Blöcke, 5 bis 11 ms). Der Index liefert nur die fälligen.
CREATE INDEX workflow_item_done_at_due_date_idx ON public.workflow_item (done_at, due_date);
