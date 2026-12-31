-- ACCESS-TENANT-RLS-001 / ACCESS-CLIENT-MODE-001.
--
-- Versandaufträge der Mandanten-E-Mails.
-- Jede Tabelle bekommt statt der Prüfung auf die Kanzlei getrennte Regeln für Personal und
-- Systemprozesse und für Kontakte. Permissive Policies gelten nebeneinander; deshalb entfällt
-- die breite Policy in derselben Migration.
--
-- Rücknahme: packages/db/prisma/rollback/20261229100600_mandantengrenze_postausgang.sql.
BEGIN;

-- mail_outbox
DROP POLICY mail_outbox_isolation ON public.mail_outbox;
CREATE POLICY mail_outbox_staff_system ON public.mail_outbox
  FOR ALL
  USING (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
  )
  WITH CHECK (
    tenant_id = (SELECT app.current_tenant_id())
    AND CASE (SELECT app.client_scope())
      WHEN 'ALL' THEN true
      WHEN 'EXCEPT' THEN client_id <> ALL ((SELECT app.client_scope_list())::uuid[])
      WHEN 'ONLY' THEN client_id = ANY ((SELECT app.client_scope_list())::uuid[])
      ELSE false
    END
    AND EXISTS (SELECT 1 FROM public.client existing WHERE existing.id = mail_outbox.client_id)
  );

COMMIT;
