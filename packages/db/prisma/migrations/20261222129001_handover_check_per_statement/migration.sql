-- Fachkatalog: CLIENT-OFFBOARDING-001
-- Eine Mandatsübergabe speichert bis zu 200 Freigaben und je Ausgabe ebenso viele
-- Quellen. Je zwei Zeilentrigger prüften jede Zeile einzeln gegen document und
-- document_version samt Zeilenschutz. Kennt der Planer den Bestand nicht (Tabelle
-- nach dem Leeren oder Einspielen noch ohne neue Statistik), läuft jede dieser
-- Prüfungen über den ganzen Dokumentbestand: 200 Fassungen bei 20.000 Dokumenten
-- brauchten 13 statt 0,2 Sekunden, unter Last riss die Abfragegrenze von 20 Sekunden.
--
-- Eine Prüfung je Anweisung liest jetzt zuerst alle Fassungen, danach alle Dokumente,
-- jede Tabelle einmal und ohne Verbund; der Aufwand wächst nicht mehr mit
-- Auswahl mal Bestand. Bedingungen, Reihenfolge und Meldungen bleiben. Ändern und
-- Löschen prüfen weiterhin die bisherigen Zeilentrigger. Der bisherige Stand der
-- Anwendung läuft damit unverändert weiter.
--
-- Aufwand beim Deploy: legt zwei Funktionen an und ersetzt Trigger, liest keine Zeilen.
BEGIN;

CREATE FUNCTION app.check_offboarding_document_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
 actor UUID:=app.current_actor_id();
 v_ids UUID[]; v_documents UUID[]; v_clean BOOLEAN[];
 d_ids UUID[]; d_tenants UUID[]; d_clients UUID[]; d_available BOOLEAN[]; d_sensitive BOOLEAN[]; d_payroll BOOLEAN[];
 bad RECORD;
BEGIN
 -- Der Abschluss derselben Übergabe wartet; die Fremdschlüsselprüfung hält hier schon KEY SHARE.
 PERFORM 1 FROM mandate_offboarding WHERE id IN (SELECT offboarding_id FROM inserted) ORDER BY id FOR NO KEY UPDATE;
 SELECT array_agg(v.id),array_agg(v.document_id),array_agg(v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL)
  INTO v_ids,v_documents,v_clean
  FROM document_version v WHERE v.id=ANY(ARRAY(SELECT document_version_id FROM inserted));
 SELECT array_agg(d.id),array_agg(d.tenant_id),array_agg(d.client_id),
   array_agg(d.deleted_at IS NULL AND d.gwg_destroyed_at IS NULL AND d.gwg_destruction_requested_at IS NULL),
   array_agg(d.classification IN('GWG_EVIDENCE','PERSONNEL','STAFF_PRIVATE') OR d.requires_payroll_access),
   array_agg(d.classification='PERSONNEL' OR d.requires_payroll_access)
  INTO d_ids,d_tenants,d_clients,d_available,d_sensitive,d_payroll
  FROM document d WHERE d.id=ANY(v_documents);
 SELECT bool_or(run.tenant_id IS DISTINCT FROM i.tenant_id OR d.tenant_id IS DISTINCT FROM i.tenant_id OR d.client_id IS DISTINCT FROM run.client_id) AS evidence,
   bool_or(run.completed_at IS NOT NULL) AS completed,
   bool_or(i.approved_by IS DISTINCT FROM actor OR i.approved_at IS NULL OR length(run.recipient)<10) AS release,
   bool_or((v.clean AND d.available) IS NOT TRUE) AS unavailable,
   bool_or(d.sensitive AND NOT i.sensitive_approved) AS sensitive,
   array_agg(DISTINCT i.tenant_id) AS tenants,
   array_agg(DISTINCT i.tenant_id) FILTER (WHERE d.payroll) AS payroll_tenants
  INTO bad
  FROM inserted i
  LEFT JOIN mandate_offboarding run ON run.id=i.offboarding_id
  LEFT JOIN unnest(v_ids,v_documents,v_clean) AS v(id,document_id,clean) ON v.id=i.document_version_id
  LEFT JOIN unnest(d_ids,d_tenants,d_clients,d_available,d_sensitive,d_payroll) AS d(id,tenant_id,client_id,available,sensitive,payroll) ON d.id=v.document_id;
 IF bad.evidence THEN RAISE EXCEPTION 'Invalid handover evidence'; END IF;
 IF bad.completed THEN RAISE EXCEPTION 'completed handover is immutable'; END IF;
 IF bad.release OR EXISTS(SELECT 1 FROM unnest(bad.tenants) AS t(id) WHERE NOT EXISTS(SELECT 1 FROM staff_user s JOIN staff_role r ON r.staff_user_id=s.id WHERE s.id=actor AND s.tenant_id=t.id AND s.active AND r.role IN('ADMIN','PARTNER'))) THEN RAISE EXCEPTION 'explicit staff release required'; END IF;
 IF bad.unavailable THEN RAISE EXCEPTION 'release document unavailable'; END IF;
 IF bad.sensitive THEN RAISE EXCEPTION 'additional sensitive release required'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(bad.payroll_tenants) AS t(id) WHERE NOT app.expansion_staff_permission(t.id,actor,'PAYROLL_MANAGE')) THEN RAISE EXCEPTION 'payroll access required'; END IF;
 RETURN NULL;
END $function$;

CREATE FUNCTION app.check_mandate_artifact_source_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
 v_ids UUID[]; v_documents UUID[]; v_hashes TEXT[];
 d_ids UUID[]; d_tenants UUID[]; d_clients UUID[];
BEGIN
 SELECT array_agg(v.id),array_agg(v.document_id),array_agg(encode(v.sha256,'hex')) INTO v_ids,v_documents,v_hashes
  FROM document_version v WHERE v.id=ANY(ARRAY(SELECT document_version_id FROM inserted));
 SELECT array_agg(d.id),array_agg(d.tenant_id),array_agg(d.client_id) INTO d_ids,d_tenants,d_clients
  FROM document d WHERE d.id=ANY(v_documents);
 IF EXISTS(SELECT 1 FROM inserted i
   LEFT JOIN mandate_artifact a ON a.id=i.artifact_id
   LEFT JOIN unnest(v_ids,v_documents,v_hashes) AS v(id,document_id,hash) ON v.id=i.document_version_id
   LEFT JOIN unnest(d_ids,d_tenants,d_clients) AS d(id,tenant_id,client_id) ON d.id=v.document_id
  WHERE (a.tenant_id=d.tenant_id AND a.client_id=d.client_id AND v.hash=i.source_hash) IS NOT TRUE) THEN RAISE EXCEPTION 'invalid artifact source'; END IF;
 IF EXISTS(SELECT 1 FROM mandate_artifact a WHERE a.id IN(SELECT artifact_id FROM inserted) AND (a.status<>'RESERVED' OR a.document_id IS NOT NULL OR a.document_version_id IS NOT NULL)) THEN RAISE EXCEPTION 'artifact sources must be bound before upload'; END IF;
 RETURN NULL;
END $function$;

CREATE OR REPLACE TRIGGER mandate_expansion_scope BEFORE UPDATE ON public.mandate_offboarding_document
 FOR EACH ROW EXECUTE FUNCTION app.mandate_expansion_scope();
CREATE OR REPLACE TRIGGER mandate_release_guard BEFORE UPDATE OR DELETE ON public.mandate_offboarding_document
 FOR EACH ROW EXECUTE FUNCTION app.guard_mandate_release();
CREATE TRIGGER mandate_offboarding_document_insert_check AFTER INSERT ON public.mandate_offboarding_document
 REFERENCING NEW TABLE AS inserted FOR EACH STATEMENT EXECUTE FUNCTION app.check_offboarding_document_insert();

CREATE OR REPLACE TRIGGER mandate_artifact_source_guard BEFORE UPDATE OR DELETE ON public.mandate_artifact_source
 FOR EACH ROW EXECUTE FUNCTION app.guard_mandate_artifact_source();
CREATE TRIGGER mandate_artifact_source_insert_check AFTER INSERT ON public.mandate_artifact_source
 REFERENCING NEW TABLE AS inserted FOR EACH STATEMENT EXECUTE FUNCTION app.check_mandate_artifact_source_insert();
DROP TRIGGER mandate_source_reservation ON public.mandate_artifact_source;
DROP FUNCTION app.guard_mandate_source_reservation();

COMMIT;
