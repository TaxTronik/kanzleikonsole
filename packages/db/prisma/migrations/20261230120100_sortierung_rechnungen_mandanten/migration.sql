-- ACCESS-TENANT-RLS-001: Rechnungsliste und Mandantenliste lesen eine Seite in Sortierreihenfolge.
--
-- Ohne passenden Index liest PostgreSQL dafür alle Zeilen der Kanzlei, prüft an jeder die
-- Zugriffsregel und sortiert danach. Mit dem Index endet die Suche nach der ersten Seite.
BEGIN;

CREATE INDEX invoice_tenant_issue_date_idx ON public.invoice (tenant_id, issue_date DESC, id DESC);
CREATE INDEX client_tenant_name_idx ON public.client (tenant_id, name, id);

COMMIT;
