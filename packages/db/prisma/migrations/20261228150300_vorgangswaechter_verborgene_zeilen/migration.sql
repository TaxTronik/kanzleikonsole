-- INV-LIFECYCLE-FREEZE-001, RISK-ARCHIVE-SNAPSHOT-001, RISK-CONFIDENTIAL-ANALYSIS-001,
-- FORM-SCHEMA-SNAPSHOT-001, TAX-DEADLINE-AUTOREQUEST-001, WORKFLOW-DEPENDENCY-001,
-- WORKFLOW-LIFECYCLE-001, ACCESS-TENANT-RLS-001
-- Positionen einer versendeten Rechnung und Markierungen einer archivierten Analyse ließen sich
-- löschen, wenn Rechnung oder Analyse dem Aufrufer verborgen sind. Ebenso unbemerkt blieben ein
-- einseitiger Verweis zwischen Frist und Anforderung, ein Kreis über Vorgänge fremder Mandanten,
-- der Jahreswechsel trotz Vorleistung und der offene Workflow-Schritt nach Abgabe im Portal.
--
-- Die Trigger laufen jetzt mit Eigentümerrecht, begrenzt auf die eigene Kanzlei. Den
-- Workflow-Schritt schließen sie nur in einem Vorgang desselben Mandanten; die Kennung gibt die
-- schreibende Person vor. workflow_dependency_scope behält das Aufruferrecht, weil die Regel
-- Zugriff auf beide Mandanten verlangt; nur die Kreissuche sieht alle Vorleistungen.
--
-- neutralize_confidential_risk_reminders prüft als direkt aufrufbare Funktion selbst: nur
-- vertrauliche Analysen der eigenen Kanzlei und nur für Personen mit Zugriff auf den Mandanten.
--
-- Aufwand beim Deploy: legt Funktionen an und ersetzt welche, liest keine Zeilen. Der
-- bisherige Stand der Anwendung läuft unverändert weiter.
BEGIN;

CREATE FUNCTION app.workflow_abhaengigkeit_kreis(p_tenant uuid, p_vorleistung uuid, p_folge uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen verrät die Funktion nichts. Die Kanzlei gibt die Zeile
  -- vor; beide Schritte hat der Trigger schon mit den Rechten des Aufrufers geprüft.
  RETURN pg_trigger_depth() > 0 AND EXISTS (
    WITH RECURSIVE reachable(id) AS (
      SELECT d.successor_item_id
        FROM public.workflow_dependency d
       WHERE d.predecessor_item_id = p_folge AND d.tenant_id = p_tenant
      UNION
      SELECT d.successor_item_id
        FROM public.workflow_dependency d
        JOIN reachable r ON d.predecessor_item_id = r.id
       WHERE d.tenant_id = p_tenant
    )
    SELECT 1 FROM reachable WHERE id = p_vorleistung
  );
END;
$function$;
REVOKE ALL ON FUNCTION app.workflow_abhaengigkeit_kreis(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.workflow_abhaengigkeit_kreis(uuid,uuid,uuid) TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.workflow_dependency_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('workflow-dependencies:'||NEW.tenant_id::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.workflow_item a JOIN public.workflow_instance ai ON ai.id=a.instance_id JOIN public.workflow_item b ON b.id=NEW.successor_item_id JOIN public.workflow_instance bi ON bi.id=b.instance_id WHERE a.id=NEW.predecessor_item_id AND ai.tenant_id=NEW.tenant_id AND bi.tenant_id=NEW.tenant_id AND ai.client_id<>bi.client_id) THEN RAISE EXCEPTION 'Invalid dependency scope'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.staff_user WHERE id=NEW.created_by AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Invalid dependency actor'; END IF;
 -- Der Kreis kann über Vorgänge laufen, die der Aufrufer nicht sieht.
 IF app.workflow_abhaengigkeit_kreis(NEW.tenant_id,NEW.predecessor_item_id,NEW.successor_item_id) THEN RAISE EXCEPTION 'Dependency cycle'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.neutralize_confidential_risk_reminders(p_tenant_id uuid, p_analysis_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_count INTEGER;
BEGIN
  WITH betroffen AS (
    SELECT r.id,
           regexp_replace(
             r.subject, '(Risiko-Recherche|Quantenlos-Review): .*$', '\1: Vertrauliche Subsumtion'
           ) AS subject,
           -- Erst der Block der Anwendung bis zur Analyse-Zeile (ein altes Zitat kann
           -- umbrechen), dann einzelne Zeilen aus nachträglich bearbeiteten Notizen.
           regexp_replace(
             regexp_replace(
               r.notes, '(^|\n)Begriff: .*?(?=Analyse: ' || p_analysis_id || ')', '\1'
             ),
             '^(Begriff|Normanker|Fundstelle): .*$\n?', '', 'gn'
           ) AS notes
      FROM public.client_reminder r
      JOIN public.risk_analysis a ON a.tenant_id = r.tenant_id AND a.client_id = r.client_id
     WHERE a.id = p_analysis_id AND a.tenant_id = p_tenant_id
       AND a.vertraulich
       AND a.tenant_id = app.current_tenant_id()
       AND (app.current_actor_type() = 'SYSTEM'
            OR (app.current_actor_type() = 'STAFF'
                AND app.notification_staff_can_access_client(
                      a.tenant_id, app.current_actor_id(), a.client_id)))
       AND (
         strpos(r.notes, 'Analyse: ' || p_analysis_id) > 0
         OR strpos(r.notes, '/subsumtion/' || p_analysis_id) > 0
         OR EXISTS (
           SELECT 1 FROM public.risk_marking m
            WHERE m.tenant_id = a.tenant_id AND m.analysis_id = a.id
              AND (m.id = r.origin_risk_marking_id OR m.reminder_id = r.id)
         )
       )
  )
  UPDATE public.client_reminder r
     SET subject = b.subject, notes = b.notes, updated_at = CURRENT_TIMESTAMP
    FROM betroffen b
   WHERE r.id = b.id AND r.tenant_id = p_tenant_id
     AND (r.subject, r.notes) IS DISTINCT FROM (b.subject, b.notes);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION app.invoice_position_protect()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
    inv_status public.invoice_status;
BEGIN
    IF TG_OP = 'UPDATE' AND (
        NEW.id IS DISTINCT FROM OLD.id OR
        NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
    ) THEN
        RAISE EXCEPTION 'Festschreibung: Identität und Rechnungszuordnung einer Position sind unveränderlich.'
            USING ERRCODE = 'restrict_violation';
    END IF;

    SELECT status INTO inv_status FROM public.invoice
        WHERE id = COALESCE(NEW.invoice_id, OLD.invoice_id)
          AND tenant_id = COALESCE(app.current_tenant_id(), tenant_id)
        FOR UPDATE;
    IF inv_status IS NOT NULL AND inv_status <> 'DRAFT' THEN
        RAISE EXCEPTION 'Festschreibung: Positionen einer versendeten Rechnung sind unveränderlich.'
            USING ERRCODE = 'restrict_violation';
    END IF;
    -- A DRAFT invoice's cascade delete sees its already removed parent.
    -- Inserts/updates must never bypass the guard through an invisible parent.
    IF inv_status IS NULL AND TG_OP <> 'DELETE' THEN
        RAISE EXCEPTION 'Festschreibung: Zugehörige Rechnung nicht gefunden.'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$function$;
REVOKE ALL ON FUNCTION app.invoice_position_protect() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.guard_risk_marking_archive()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  parent_id UUID;
  parent_tenant UUID;
  parent_archived TIMESTAMPTZ;
  parent_client UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id
    OR NEW.analysis_id IS DISTINCT FROM OLD.analysis_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id) THEN
    RAISE EXCEPTION 'Risk marking identity is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    parent_id := OLD.analysis_id;
    parent_tenant := OLD.tenant_id;
  ELSE
    parent_id := NEW.analysis_id;
    parent_tenant := NEW.tenant_id;
  END IF;

  -- Serializes inserts/updates/deletes with snapshot reads and final CAS. After
  -- waiting PostgreSQL reads the committed parent version, including archived_at.
  SELECT archived_at, client_id INTO parent_archived, parent_client
    FROM public.risk_analysis WHERE id = parent_id AND tenant_id = parent_tenant
     AND tenant_id = COALESCE(app.current_tenant_id(), tenant_id) FOR UPDATE;
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; -- parent/tenant cascade
    RAISE EXCEPTION 'Risk analysis not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF parent_archived IS NOT NULL THEN
    IF TG_OP = 'UPDATE' THEN
      IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
      IF NEW.matched_text = '' AND NEW.notiz IS NULL
        AND NEW.kontrolle IS NULL AND NEW.label IS NULL
        AND (NEW.begriff = OLD.begriff
          OR (OLD.herkunft = 'BERATER' AND NEW.begriff = 'Anonymisiert'))
        AND (to_jsonb(NEW)
              - ARRAY['matched_text', 'notiz', 'kontrolle', 'label', 'begriff', 'updated_at']) =
            (to_jsonb(OLD)
              - ARRAY['matched_text', 'notiz', 'kontrolle', 'label', 'begriff', 'updated_at'])
        AND app.risk_retention_redaction_allowed(parent_tenant, parent_client) THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Archived risk marking is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION app.guard_risk_marking_archive() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.freeze_submission_schema()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE frozen JSONB;
BEGIN
 IF TG_OP = 'UPDATE' THEN
   IF NEW.schema_snapshot IS DISTINCT FROM OLD.schema_snapshot OR NEW.template_id IS DISTINCT FROM OLD.template_id THEN
     RAISE EXCEPTION 'Frozen submission schema cannot be changed';
   END IF;
   RETURN NEW;
 END IF;
 PERFORM id FROM public.form_template WHERE id = NEW.template_id AND tenant_id = NEW.tenant_id
   AND tenant_id = COALESCE(app.current_tenant_id(), tenant_id) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid form template scope'; END IF;
 SELECT jsonb_build_object('version', 1, 'name', t.name, 'description', t.description, 'introMd', t.intro_md,
   'fields', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.id,'key',f.key,'label',f.label,'type',f.type,
    'required',f.required,'options',f.options,'helpText',f.help_text,'defaultValue',f.default_value,
    'minValue',f.min_value,'maxValue',f.max_value) ORDER BY f.position) FROM public.form_field f WHERE f.template_id=t.id),'[]'::jsonb))
 INTO frozen FROM public.form_template t WHERE t.id = NEW.template_id;
 -- Campaigns may bind an older campaign-frozen revision. Ordinary inserts use the current revision.
 IF NEW.schema_snapshot IS NULL THEN NEW.schema_snapshot := frozen; END IF;
 IF NEW.schema_snapshot->>'version' IS DISTINCT FROM '1' OR jsonb_typeof(NEW.schema_snapshot->'fields') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'Invalid frozen form schema';
 END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION app.freeze_submission_schema() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.workflow_period_assignment_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF NEW.assessment_year IS DISTINCT FROM OLD.assessment_year THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('workflow-dependencies:'||NEW.tenant_id::text,0));
    IF EXISTS (
      SELECT 1 FROM public.workflow_dependency d
      JOIN public.workflow_item i ON i.id=d.predecessor_item_id OR i.id=d.successor_item_id
      WHERE d.tenant_id=NEW.tenant_id AND i.instance_id=NEW.id
    ) THEN RAISE EXCEPTION 'Remove workflow dependencies before changing their assessment year'; END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION app.workflow_period_assignment_guard() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.enforce_tax_deadline_request_link()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  current_deadline public."tax_deadline"%ROWTYPE;
  current_request public."request"%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME = 'tax_deadline' THEN
    -- Deferred Trigger müssen den finalen Zeilenzustand erneut lesen: dieselbe
    -- Transaktion kann nach dem auslösenden UPDATE noch die Gegenseite ändern
    -- oder die Zeile löschen (z. B. FK-SET-NULL bei Neu-Materialisierung).
    SELECT * INTO current_deadline
      FROM public."tax_deadline" deadline
     WHERE deadline.id = NEW.id;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;

    IF current_deadline.request_id IS NULL THEN
      IF EXISTS (
        SELECT 1
          FROM public."request" request_row
         WHERE request_row.tax_deadline_id = current_deadline.id
           AND NOT (
             current_deadline.auto_request_notification_status = 'ORPHANED'
             AND request_row.status IN ('RESPONDED', 'CLOSED', 'CANCELLED')
             AND request_row.tenant_id = current_deadline.tenant_id
             AND request_row.client_id = current_deadline.client_id
           )
      ) THEN
        RAISE EXCEPTION
          'tax_deadline/request pointer mismatch for deadline %',
          current_deadline.id;
      END IF;
    ELSE
      IF NOT EXISTS (
        SELECT 1
          FROM public."request" request_row
         WHERE request_row.id = current_deadline.request_id
           AND request_row.tax_deadline_id = current_deadline.id
           AND request_row.tenant_id = current_deadline.tenant_id
           AND request_row.client_id = current_deadline.client_id
      ) THEN
        RAISE EXCEPTION
          'tax_deadline/request pointer mismatch for deadline %',
          current_deadline.id;
      END IF;
    END IF;
  ELSE
    SELECT * INTO current_request
      FROM public."request" request_row
     WHERE request_row.id = NEW.id;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;

    IF current_request.tax_deadline_id IS NULL THEN
      IF EXISTS (
        SELECT 1
          FROM public."tax_deadline" deadline
         WHERE deadline.request_id = current_request.id
      ) THEN
        RAISE EXCEPTION
          'request/tax_deadline pointer mismatch for request %',
          current_request.id;
      END IF;
    ELSE
      IF NOT EXISTS (
        SELECT 1
          FROM public."tax_deadline" deadline
         WHERE deadline.id = current_request.tax_deadline_id
           AND deadline.tenant_id = current_request.tenant_id
           AND deadline.client_id = current_request.client_id
           AND (
             deadline.request_id = current_request.id
             OR (
               deadline.request_id IS NULL
               AND deadline.auto_request_notification_status = 'ORPHANED'
               AND current_request.status IN ('RESPONDED', 'CLOSED', 'CANCELLED')
             )
           )
      ) THEN
        RAISE EXCEPTION
          'request/tax_deadline pointer mismatch for request %',
          current_request.id;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.enforce_tax_deadline_request_link() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.trg_request_closed_complete_workflow_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF NEW.workflow_item_id IS NOT NULL
     AND NEW.closed_at IS NOT NULL
     AND (OLD.closed_at IS NULL OR OLD.workflow_item_id IS NULL) THEN
    UPDATE public."workflow_item"
       SET done_at = COALESCE(done_at, NEW.closed_at),
           done_by_staff = COALESCE(done_by_staff, NEW.closed_by_staff)
     WHERE id = NEW.workflow_item_id
       AND done_at IS NULL
       AND EXISTS (
         SELECT 1
           FROM public.workflow_instance i
          WHERE i.id = workflow_item.instance_id
            AND i.tenant_id = NEW.tenant_id
            AND i.client_id = NEW.client_id
       );
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.trg_request_closed_complete_workflow_item() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.trg_submission_submitted_complete_workflow_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF NEW.workflow_item_id IS NOT NULL
     AND NEW.submitted_at IS NOT NULL
     AND OLD.submitted_at IS NULL THEN
    UPDATE public."workflow_item"
       SET done_at = COALESCE(done_at, NEW.submitted_at)
     WHERE id = NEW.workflow_item_id
       AND done_at IS NULL
       AND EXISTS (
         SELECT 1
           FROM public.workflow_instance i
          WHERE i.id = workflow_item.instance_id
            AND i.tenant_id = NEW.tenant_id
            AND i.client_id = NEW.client_id
       );
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.trg_submission_submitted_complete_workflow_item() FROM PUBLIC;

COMMIT;
