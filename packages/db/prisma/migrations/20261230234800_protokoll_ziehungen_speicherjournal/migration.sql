-- Prüfprotokoll, Los-Ziehungen und Speicherjournal
-- AUDIT-HASH-CHAIN-001, TCMS-SAMPLE-PROOF-001, DOC-UPLOAD-JOURNAL-001
--
-- Personal und Kontakte schreiben Protokolleinträge nur unter eigener Kennung. Los-Ziehungen
-- nennen Vorgänge aller Mandanten und gehören der Leitung. Das Speicherjournal liest nur der
-- Systemprozess; Lohnberechtigte merken dort allein den Speicherort eines eigenen, noch offenen
-- Uploads vor.
--
-- Vorgabe des Releases: Die Dateien laufen mit psql ohne umschließende Transaktion.
BEGIN;

ALTER POLICY audit_log_isolation ON public.audit_log
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND ((SELECT app.current_actor_type()) = 'SYSTEM'
      OR (actor_id = (SELECT app.current_actor_id())
        AND actor_type::text = (SELECT app.current_actor_type())))
  );

ALTER POLICY risk_los_ziehung_isolation ON public.risk_los_ziehung
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY storage_orphan_select ON public.storage_orphan
  USING ((SELECT app.current_actor_type()) = 'SYSTEM'
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY storage_orphan_insert ON public.storage_orphan
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND ((SELECT app.current_actor_type()) = 'SYSTEM'
      OR ((SELECT app.staff_has_permission('PAYROLL_MANAGE'))
        AND intent AND source = 'payroll-upload-discarded'
        AND EXISTS (
          SELECT 1 FROM public.payroll_attachment upload
           WHERE upload.tenant_id = storage_orphan.tenant_id
             AND upload.storage_bucket = storage_orphan.storage_bucket
             AND upload.storage_key = storage_orphan.storage_key
             AND upload.status = 'PENDING')))
  );

COMMIT;
