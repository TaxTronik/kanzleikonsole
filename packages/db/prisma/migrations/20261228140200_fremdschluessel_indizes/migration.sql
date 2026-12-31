-- ACCESS-TENANT-RLS-001 / Review-Finding D-05.
--
-- mandate_artifact, vdb_record und year_end_campaign_entry hatten als einzige Tabellen
-- mit Mandantenbezug keinen Index, der mit dem Mandanten beginnt. Lohnexporte und
-- Einladungen werden je Lohnvorgang gelesen (Detailseite, Export, neuer Link).
BEGIN;

CREATE INDEX mandate_artifact_tenant_id_client_id_idx
  ON public.mandate_artifact (tenant_id, client_id);
CREATE INDEX vdb_record_tenant_id_client_id_idx
  ON public.vdb_record (tenant_id, client_id);
CREATE INDEX year_end_campaign_entry_tenant_id_client_id_idx
  ON public.year_end_campaign_entry (tenant_id, client_id);
CREATE INDEX payroll_employee_invite_intake_id_idx
  ON public.payroll_employee_invite (intake_id);
CREATE INDEX payroll_export_intake_id_idx
  ON public.payroll_export (intake_id);

COMMIT;
