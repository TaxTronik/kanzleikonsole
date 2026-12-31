-- Rücknahme von 20261230234800_protokoll_ziehungen_speicherjournal: Personal liest
-- danach wieder Los-Ziehungen und Speicherjournal.
BEGIN;

ALTER POLICY audit_log_isolation ON public.audit_log
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE WHEN (SELECT app.client_scope()) IS NOT NULL THEN true
      ELSE actor_id = (SELECT app.current_actor_id())
        AND actor_type::text = (SELECT app.current_actor_type()) END
  );

ALTER POLICY risk_los_ziehung_isolation ON public.risk_los_ziehung
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY storage_orphan_select ON public.storage_orphan
  USING (((SELECT app.current_actor_type()) = 'SYSTEM'
      OR (SELECT app.staff_has_permission('PAYROLL_MANAGE')))
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY storage_orphan_insert ON public.storage_orphan
  WITH CHECK (((SELECT app.current_actor_type()) = 'SYSTEM'
      OR (SELECT app.staff_has_permission('PAYROLL_MANAGE')))
    AND tenant_id = (SELECT app.current_tenant_id()));

COMMIT;
