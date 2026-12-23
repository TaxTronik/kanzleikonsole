-- Fachkatalog: MAIL-OUTBOX-001, TAX-DEADLINE-AUTOREQUEST-001, WORKFLOW-LIFECYCLE-001
--
-- Nach dem Restore wartet nichts mehr auf einen automatischen Versand, jeder
-- angehaltene Auftrag steht mit Grund und Hinweis bereit, und begonnene oder
-- erledigte Aufträge sind unverändert (siehe wartender-versand-fixtures.sql).
DO $$
DECLARE
  v_tenant CONSTANT uuid := '10000000-0000-4000-8000-000000001600';
  v_state text;
  v_expected text;
BEGIN
  SELECT string_agg(right(id::text, 4) || ' ' || status, ', ' ORDER BY id) INTO v_state
    FROM mail_outbox WHERE tenant_id = v_tenant;
  v_expected := '1601 UNKNOWN, 1602 UNKNOWN, 1603 SENDING, 1604 PROVIDER_ACCEPTED';
  IF v_state IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'E-Mails: %, erwartet %', v_state, v_expected;
  END IF;
  IF (SELECT count(*) FROM mail_outbox
       WHERE tenant_id = v_tenant AND status = 'UNKNOWN' AND escalated_at IS NOT NULL
         AND last_error LIKE '%wiederhergestellten Sicherung%' AND payload <> '{}'::jsonb) <> 2 THEN
    RAISE EXCEPTION 'E-Mails: Grund, Eskalation oder Inhalt für „Erneut senden“ fehlt.';
  END IF;

  SELECT auto_request_notification_status || '|' || auto_request_notification_attempt_count
         || '|' || (auto_request_notification_escalated_at IS NOT NULL) INTO v_state
    FROM tax_deadline WHERE tenant_id = v_tenant;
  IF v_state IS DISTINCT FROM 'UNKNOWN|0|true' THEN
    RAISE EXCEPTION 'Automatische Anforderung: %, erwartet UNKNOWN|0|true', v_state;
  END IF;

  SELECT string_agg(right(id::text, 4) || ' ' || status, ', ' ORDER BY id) INTO v_state
    FROM n8n_delivery WHERE tenant_id = v_tenant;
  IF v_state IS DISTINCT FROM '1601 FAILED, 1603 DELIVERED' THEN
    RAISE EXCEPTION 'n8n-Zustellungen: %', v_state;
  END IF;
  SELECT string_agg(status || ' ' || n, ', ' ORDER BY status) INTO v_state
    FROM (SELECT status::text AS status, count(*) AS n FROM n8n_outbox WHERE tenant_id = v_tenant GROUP BY 1) s;
  IF v_state IS DISTINCT FROM 'DELIVERED 1, FAILED 1, UNROUTED 2' THEN
    RAISE EXCEPTION 'n8n-Ereignisse: %', v_state;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM workflow_n8n_dispatch d JOIN n8n_outbox o ON o.id = d.outbox_id
                  WHERE d.tenant_id = v_tenant AND d.enqueued_at IS NULL AND d.settled_status = 'UNROUTED'
                    AND o.dedupe_key = 'workflow-dispatch:' || d.id) THEN
    RAISE EXCEPTION 'Das Ereignis des Workflow-Schritts ist noch offen.';
  END IF;

  -- Der Auftrag ohne Vorgang meldet sich am Mandanten.
  SELECT string_agg(kind || ' ' || resource_type, ', ' ORDER BY kind::text, resource_type) INTO v_state
    FROM notification WHERE tenant_id = v_tenant AND read_at IS NULL AND staff_id IS NULL;
  v_expected := 'SYSTEM_MAIL_FAILED client, SYSTEM_MAIL_FAILED request, TAX_DEADLINE_NOTIFICATION_FAILED tax_deadline';
  IF v_state IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'Hinweise der Kanzlei: %, erwartet %', v_state, v_expected;
  END IF;
END $$;
