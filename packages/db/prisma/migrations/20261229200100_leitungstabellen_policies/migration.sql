-- ACCESS-TENANT-RLS-001: Tabellen, die nur die Leitung und Systemprozesse brauchen.
--
-- Nachweise des Protokolls, Sicherungen, Betroffenenanfragen und die n8n-Anbindung sieht
-- in der Anwendung allein die Leitung (requireAdmin); die Datenbank gab sie bisher allen
-- mit dem Kontext der Kanzlei. app.client_scope() = 'ALL' gilt für Leitung und
-- Systemprozess, siehe 20261229200000_kanzleitabellen_policies.
--
-- Rücknahme: packages/db/prisma/rollback/20261229200000_personal_und_kanzlei.sql.
BEGIN;

-- Nachweise schreibt der Eigentümer, außer den Tagessiegeln des Workers.
DROP POLICY audit_anchor_isolation ON public.audit_anchor;
CREATE POLICY audit_anchor_select ON public.audit_anchor FOR SELECT
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY audit_archive_isolation ON public.audit_archive;
CREATE POLICY audit_archive_select ON public.audit_archive FOR SELECT
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY audit_seal_isolation ON public.audit_seal
  USING ((SELECT app.current_actor_type()) = 'SYSTEM'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.current_actor_type()) = 'SYSTEM'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY audit_verify_checkpoint_isolation ON public.audit_verify_checkpoint;
CREATE POLICY audit_verify_checkpoint_select ON public.audit_verify_checkpoint FOR SELECT
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

DROP POLICY backup_record_isolation ON public.backup_record;
CREATE POLICY backup_record_select ON public.backup_record FOR SELECT
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Anfragen nimmt die Leitung auf; den Export schreibt der Worker.
DROP POLICY dsgvo_request_isolation ON public.dsgvo_request;
CREATE POLICY dsgvo_request_select ON public.dsgvo_request FOR SELECT
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY dsgvo_request_insert ON public.dsgvo_request FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY dsgvo_request_update ON public.dsgvo_request FOR UPDATE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Rückmeldungen von n8n kommen ohne Person an.
DROP POLICY n8n_callback_receipt_isolation ON public.n8n_callback_receipt;
CREATE POLICY n8n_callback_receipt_select ON public.n8n_callback_receipt FOR SELECT
  USING ((SELECT app.current_actor_type()) = 'SYSTEM'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY n8n_callback_receipt_insert ON public.n8n_callback_receipt FOR INSERT
  WITH CHECK ((SELECT app.current_actor_type()) = 'SYSTEM'
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY n8n_callback_receipt_update ON public.n8n_callback_receipt FOR UPDATE
  USING ((SELECT app.current_actor_type()) = 'SYSTEM'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.current_actor_type()) = 'SYSTEM'
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY n8n_connection_isolation ON public.n8n_connection
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY n8n_delivery_isolation ON public.n8n_delivery
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY n8n_event_subscription_isolation ON public.n8n_event_subscription
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Ereignisse ohne Kanzlei legt nur der Eigentümer an (server/n8n/outbox.ts).
ALTER POLICY n8n_outbox_isolation ON public.n8n_outbox
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

ALTER POLICY n8n_webhook_endpoint_isolation ON public.n8n_webhook_endpoint
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

COMMIT;
