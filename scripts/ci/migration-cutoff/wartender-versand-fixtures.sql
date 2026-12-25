-- Fachkatalog: MAIL-OUTBOX-001, TAX-DEADLINE-AUTOREQUEST-001, WORKFLOW-LIFECYCLE-001
--
-- Versand, der beim Sichern noch wartete (E-Mails, Mail zu einer automatischen
-- Anforderung, n8n-Zustellung, n8n-Ereignisse), daneben ein begonnener Versuch
-- und erledigte Aufträge. restore-altstand.sh spielt den Dump ein und prüft mit
-- wartender-versand-asserts.sql, dass davon nichts mehr von selbst hinausgeht.
SET TIME ZONE 'UTC';
BEGIN;
-- Nur Fixtures: ohne GwG-Freigabe des Mandanten und ohne Vorgeschichte.
SET LOCAL session_replication_role = replica;

INSERT INTO tenant (id, slug, name, updated_at) VALUES
  ('10000000-0000-4000-8000-000000001600', 'wartender-versand', 'Kanzlei Beispiel', now());
INSERT INTO staff_user (id, tenant_id, email, full_name, password_hash, updated_at) VALUES
  ('20000000-0000-4000-8000-000000001600', '10000000-0000-4000-8000-000000001600',
   'versand@example.test', 'Anna Muster', 'x', now());
INSERT INTO client (id, tenant_id, kind, name, updated_at) VALUES
  ('30000000-0000-4000-8000-000000001600', '10000000-0000-4000-8000-000000001600',
   'JURPERS', 'Max Beispiel GmbH', now());

INSERT INTO request (id, tenant_id, client_id, title, description, created_by_staff, status, tax_deadline_id, updated_at)
SELECT id::uuid, '10000000-0000-4000-8000-000000001600', '30000000-0000-4000-8000-000000001600',
       'Unterlagen', 'Bitte Unterlagen hochladen.', '20000000-0000-4000-8000-000000001600',
       'OPEN', deadline::uuid, now()
  FROM (VALUES
    ('40000000-0000-4000-8000-000000001601', NULL),
    ('40000000-0000-4000-8000-000000001602', '50000000-0000-4000-8000-000000001602')
  ) AS v(id, deadline);
INSERT INTO tax_deadline (id, tenant_id, client_id, kind, period, due_date, status, request_id,
  auto_request_notification_status, auto_request_notification_next_attempt_at, updated_at)
VALUES ('50000000-0000-4000-8000-000000001602', '10000000-0000-4000-8000-000000001600',
  '30000000-0000-4000-8000-000000001600', 'USTA_MONATLICH', '2026-09', '2026-10-12', 'IN_PROGRESS',
  '40000000-0000-4000-8000-000000001602', 'QUEUED', now(), now());

-- Der zweite Auftrag gehört zu einer Anforderung, die es nicht mehr gibt.
INSERT INTO mail_outbox (id, tenant_id, client_id, kind, purpose, resource_type, resource_id,
  staff_href, payload, secret_vars_enc, status, attempt_count, next_attempt_at, last_attempt_at, accepted_at)
SELECT id::uuid, '10000000-0000-4000-8000-000000001600', '30000000-0000-4000-8000-000000001600',
       'CLIENT_CONTACTS', 'request-opened', 'request', resource::uuid, '/staff/requests/' || resource,
       payload::jsonb, secret, status::mail_outbox_status, attempts, next_at, last_at, accepted_at
  FROM (VALUES
    ('60000000-0000-4000-8000-000000001601', '40000000-0000-4000-8000-000000001601',
     '{"templateSlug":"request-opened"}', NULL, 'QUEUED', 0, now(), NULL::timestamptz, NULL::timestamptz),
    ('60000000-0000-4000-8000-000000001602', '40000000-0000-4000-8000-0000000016ff',
     '{"templateSlug":"request-opened"}', 'geheim', 'RETRY_PENDING', 2, now(), now(), NULL),
    ('60000000-0000-4000-8000-000000001603', '40000000-0000-4000-8000-000000001601',
     '{"templateSlug":"request-opened"}', NULL, 'SENDING', 1, NULL, now(), NULL),
    ('60000000-0000-4000-8000-000000001604', '40000000-0000-4000-8000-000000001601',
     '{}', NULL, 'PROVIDER_ACCEPTED', 1, NULL, now(), now())
  ) AS v(id, resource, payload, secret, status, attempts, next_at, last_at, accepted_at);

INSERT INTO n8n_outbox (id, tenant_id, event, payload, status, updated_at) VALUES
  ('70000000-0000-4000-8000-000000001601', '10000000-0000-4000-8000-000000001600', 'request.created', '{}', 'PENDING', now()),
  ('70000000-0000-4000-8000-000000001602', '10000000-0000-4000-8000-000000001600', 'request.created', '{}', 'PENDING', now()),
  ('70000000-0000-4000-8000-000000001603', '10000000-0000-4000-8000-000000001600', 'request.created', '{}', 'DELIVERED', now());
INSERT INTO n8n_delivery (id, tenant_id, outbox_id, endpoint_name_snapshot, target_url, status, updated_at) VALUES
  ('71000000-0000-4000-8000-000000001601', '10000000-0000-4000-8000-000000001600',
   '70000000-0000-4000-8000-000000001601', 'Route', 'https://n8n.example.test/webhook/anforderung', 'PENDING', now()),
  ('71000000-0000-4000-8000-000000001603', '10000000-0000-4000-8000-000000001600',
   '70000000-0000-4000-8000-000000001603', 'Route', 'https://n8n.example.test/webhook/anforderung', 'DELIVERED', now());

INSERT INTO workflow_instance (id, tenant_id, client_id, name, started_by_staff) VALUES
  ('80000000-0000-4000-8000-000000001600', '10000000-0000-4000-8000-000000001600',
   '30000000-0000-4000-8000-000000001600', 'Vorgang', '20000000-0000-4000-8000-000000001600');
INSERT INTO workflow_item (id, instance_id, position, title, kind, updated_at) VALUES
  ('81000000-0000-4000-8000-000000001600', '80000000-0000-4000-8000-000000001600', 1, 'Schritt', 'N8N_TRIGGER', now());
INSERT INTO workflow_n8n_dispatch (id, item_id, tenant_id, actor_staff_id, event, payload) VALUES
  ('82000000-0000-4000-8000-000000001600', '81000000-0000-4000-8000-000000001600',
   '10000000-0000-4000-8000-000000001600', '20000000-0000-4000-8000-000000001600',
   'workflow.step.beispiel', '{"itemId":"81000000-0000-4000-8000-000000001600"}');
COMMIT;
