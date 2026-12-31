-- GWG-RETENTION-DESTRUCTION-001: Verweise auf eine Dokumentversion halten die Pflichtvernichtung
-- nicht auf.
--
-- Die Leitung löscht zuerst die Dateien, danach schließt app.destroy_gwg_document_versions ab.
-- Ein Dokument ohne Schutzstufe darf Nachweis einer Vollmachtsmeldung, Quelle oder Ausgabe des
-- Belegassistenten, Datei eines eingereichten Formulars oder Beleg für fibu sein und danach
-- GwG-Beleg werden. Deren Fremdschlüssel ohne Kaskade hielten die Version fest: Die Dateien
-- waren fort, der Abschluss scheiterte, auch bei jeder Wiederholung.
--
-- Die Fremdschlüssel bleiben, wie sie sind; außerhalb der Vernichtung schützen sie die Version
-- weiter. Der Abschluss löst die Verweise selbst: Historie behält ihre Zeile samt Prüfsumme und
-- verliert nur den Verweis; eine Zeile, die ohne die Datei nichts aussagt, geht mit ihr.
--
-- Trigger auf Tabellen, die auch das Portal schreibt, lesen Dokumente weiter über app.read_schema().
BEGIN;

-- Für die Schutztrigger der verweisenden Tabellen: Leert die Änderung nur Verweise auf Versionen
-- des Belegs, den app.destroy_gwg_document_versions gerade vernichtet? Ohne SECURITY DEFINER,
-- weil CURRENT_USER die laufende Vernichtung ausweist.
CREATE FUNCTION app.gwg_vernichtung_loest_verweis(p_alt jsonb, p_neu jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  beleg TEXT := current_setting('app.gwg_destroy_document_id', TRUE);
BEGIN
  IF COALESCE(beleg, '') = '' OR CURRENT_USER IS DISTINCT FROM (
    SELECT pg_get_userbyid(p.proowner)
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure('app.destroy_gwg_document_versions(uuid)')
  ) THEN
    RETURN FALSE;
  END IF;
  RETURN NOT EXISTS (
    SELECT 1
      FROM jsonb_each_text(p_alt) alt
      JOIN jsonb_each_text(p_neu) neu USING (key)
     WHERE neu.value IS DISTINCT FROM alt.value
       AND (neu.value IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM public.document_version v
          WHERE v.id::text = alt.value AND v.document_id::text = beleg
       ))
  );
END
$function$;
REVOKE ALL ON FUNCTION app.gwg_vernichtung_loest_verweis(jsonb, jsonb) FROM PUBLIC;
-- Trigger laufen mit den Rechten der Rolle, die schreibt.
GRANT EXECUTE ON FUNCTION app.gwg_vernichtung_loest_verweis(jsonb, jsonb)
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

CREATE OR REPLACE FUNCTION app.destroy_gwg_document_versions(p_document_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  versionen UUID[];
  deleted_count INTEGER;
BEGIN
  PERFORM app.assert_gwg_document_destruction_due(p_document_id);
  PERFORM set_config('app.gwg_destroy_document_id', p_document_id::TEXT, TRUE);
  versionen := ARRAY(
    SELECT v.id FROM public.document_version v WHERE v.document_id = p_document_id
  );
  -- Jeder Fremdschlüssel ohne Kaskade auf document_version steht hier; sonst scheiterte der
  -- Abschluss, nachdem die Aktion die Dateien gelöscht hat. Historie behält ihre Zeile.
  UPDATE public.vdb_record SET evidence_version_id = NULL
   WHERE evidence_version_id = ANY (versionen);
  UPDATE public.client_assistance_case SET source_document_version_id = NULL
   WHERE source_document_version_id = ANY (versionen);
  UPDATE public.client_assistance_case SET external_document_version_id = NULL
   WHERE external_document_version_id = ANY (versionen);
  UPDATE public.client_assistance_revision SET source_version_id = NULL
   WHERE source_version_id = ANY (versionen);
  UPDATE public.client_assistance_revision SET external_version_id = NULL
   WHERE external_version_id = ANY (versionen);
  -- Beschreiben nur die vernichtete Datei.
  DELETE FROM public.client_assistance_output WHERE document_version_id = ANY (versionen);
  DELETE FROM public.form_submission_revision_file WHERE document_version_id = ANY (versionen);
  -- Freigegebene Verweise des Tax-CMS und von fibu (TCMS-NACHWEIS-001, FIBU-NACHWEIS-001). Offen
  -- ist keiner: Die Prüfung oben weist ihn ab, und ein in fibu gebundenes Dokument wird kein
  -- GwG-Beleg (app.guard_fibu_referenced_document_scope).
  DELETE FROM public.tcms_document_reference
   WHERE document_id = p_document_id AND released_at IS NOT NULL;
  -- Mit der freigegebenen Bindung geht der Stand ihrer Abholung, der auf sie verweist. fibu hat
  -- die Abholung dann selbst abgeschlossen und bietet die Datei nicht wieder an.
  DELETE FROM public.fibu_abholung abholung
   USING public.fibu_document_reference bindung
   WHERE abholung.document_reference_id = bindung.id
     AND bindung.document_id = p_document_id AND bindung.released_at IS NOT NULL;
  DELETE FROM public.fibu_document_reference
   WHERE document_id = p_document_id AND released_at IS NOT NULL;
  DELETE FROM public."document_version" WHERE "document_id" = p_document_id;
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  UPDATE public."gwg_id_document" SET "document_id" = NULL
   WHERE "document_id" = p_document_id;
  UPDATE public."document"
     SET "title" = 'VERNICHTET',
         "mime_type" = 'application/x-destroyed',
         "deleted_at" = CURRENT_TIMESTAMP,
         "deleted_by_staff" = CASE
           WHEN app.current_actor_type() = 'STAFF' THEN app.current_actor_id()
           ELSE NULL
         END,
         "delete_reason" = 'GwG-Pflichtvernichtung nach Ablauf der Aufbewahrungsfrist',
         "gwg_destroyed_at" = CURRENT_TIMESTAMP,
         "gwg_destruction_error" = NULL,
         "shared_with_client_at" = NULL,
         "shared_by_staff" = NULL,
         "updated_at" = CURRENT_TIMESTAMP
   WHERE "id" = p_document_id;
  PERFORM set_config('app.gwg_destroy_document_id', '', TRUE);
  RETURN deleted_count;
END;
$function$;

CREATE OR REPLACE FUNCTION app.guard_mandate_immutable_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF TG_OP='UPDATE' AND app.gwg_vernichtung_loest_verweis(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'mandate history is immutable';
END $function$;

CREATE OR REPLACE FUNCTION app.assistance_history_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF TG_OP='UPDATE' AND app.gwg_vernichtung_loest_verweis(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'assistance history is append only';
END $function$;

CREATE OR REPLACE FUNCTION app.mandate_expansion_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE scope_client UUID; scope_tenant UUID;
BEGIN
 IF TG_OP='UPDATE' AND app.gwg_vernichtung_loest_verweis(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='mandate_offboarding_document' THEN
  IF TG_OP='UPDATE' AND pg_trigger_depth()>1 AND NEW.document_version_id IS NULL AND OLD.document_version_id IS NOT NULL AND (to_jsonb(NEW)-'document_version_id')=(to_jsonb(OLD)-'document_version_id') THEN RETURN NEW; END IF;
 END IF;
 IF TG_TABLE_NAME IN('mandate_structure_version','mandate_offboarding','vdb_record') THEN
  IF TG_OP='INSERT' OR ROW(NEW.tenant_id,NEW.client_id) IS DISTINCT FROM ROW(OLD.tenant_id,OLD.client_id) THEN PERFORM app.lock_referenced_client(NEW.tenant_id,NEW.client_id,TG_TABLE_NAME); END IF;
  IF NOT EXISTS(SELECT 1 FROM public.client WHERE id=NEW.client_id AND tenant_id=NEW.tenant_id AND anonymized_at IS NULL) OR NOT EXISTS(SELECT 1 FROM public.staff_user WHERE id=NEW.created_by AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Invalid mandate or actor scope'; END IF;
 ELSIF TG_TABLE_NAME='mandate_structure_node' THEN
  IF (TG_OP='INSERT' OR ROW(NEW.tenant_id,NEW.linked_client_id) IS DISTINCT FROM ROW(OLD.tenant_id,OLD.linked_client_id)) AND EXISTS(SELECT 1 FROM public.client WHERE id=NEW.linked_client_id AND tenant_id=NEW.tenant_id) THEN PERFORM app.lock_referenced_client(NEW.tenant_id,NEW.linked_client_id,TG_TABLE_NAME); END IF;
  IF NOT EXISTS(SELECT 1 FROM public.mandate_structure_version WHERE id=NEW.version_id AND tenant_id=NEW.tenant_id) OR (NEW.linked_client_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.client WHERE id=NEW.linked_client_id AND tenant_id=NEW.tenant_id AND anonymized_at IS NULL)) THEN RAISE EXCEPTION 'Invalid structure scope'; END IF;
 ELSIF TG_TABLE_NAME='mandate_structure_edge' THEN
  IF NOT EXISTS(SELECT 1 FROM public.mandate_structure_node a JOIN public.mandate_structure_node b ON b.id=NEW.to_node_id WHERE a.id=NEW.from_node_id AND a.version_id=NEW.version_id AND b.version_id=NEW.version_id AND a.tenant_id=NEW.tenant_id AND b.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Invalid structure endpoints'; END IF;
 ELSIF TG_TABLE_NAME='mandate_offboarding_document' THEN
  SELECT client_id,tenant_id INTO scope_client,scope_tenant FROM public.mandate_offboarding WHERE id=NEW.offboarding_id;
  IF scope_tenant IS DISTINCT FROM NEW.tenant_id OR NOT EXISTS(SELECT 1 FROM public.document_version v JOIN public.document d ON d.id=v.document_id WHERE v.id=NEW.document_version_id AND d.client_id=scope_client AND d.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Invalid handover evidence'; END IF;
 END IF;
 IF TG_TABLE_NAME='vdb_record' THEN
  IF NOT EXISTS(SELECT 1 FROM public.power_of_attorney WHERE id=NEW.poa_id AND tenant_id=NEW.tenant_id AND client_id=NEW.client_id) OR (NEW.evidence_version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.document_version v JOIN public.document d ON d.id=v.document_id WHERE v.id=NEW.evidence_version_id AND d.client_id=NEW.client_id AND d.tenant_id=NEW.tenant_id)) THEN RAISE EXCEPTION 'Invalid VDB evidence'; END IF;
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.guard_assistance_case()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE gueltig BOOLEAN;
BEGIN
 IF TG_OP='UPDATE' AND app.gwg_vernichtung_loest_verweis(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.client WHERE id=NEW.client_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'tenant/client mismatch'; END IF;
 IF NEW.source_document_version_id IS NOT NULL THEN
  EXECUTE format($q$SELECT EXISTS(
    SELECT 1 FROM %1$I.document_version v JOIN %1$I.document d ON d.id=v.document_id
     WHERE v.id=$1 AND d.tenant_id=$2 AND d.client_id=$3 AND d.deleted_at IS NULL AND d.gwg_destroyed_at IS NULL AND d.gwg_destruction_requested_at IS NULL
       AND d.classification NOT IN('GWG_EVIDENCE','STAFF_PRIVATE','PERSONNEL') AND NOT d.requires_payroll_access AND v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL
       AND encode(v.sha256,'hex')=$4 AND ($5<>'CLIENT_CONTACT' OR d.shared_with_client_at IS NOT NULL))$q$, app.read_schema())
    INTO gueltig USING NEW.source_document_version_id,NEW.tenant_id,NEW.client_id,NEW.source_hash,app.current_actor_type();
  IF NOT gueltig THEN RAISE EXCEPTION 'invalid original document'; END IF;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.tenant_id,NEW.client_id,NEW.kind,NEW.title,NEW.schema_snapshot) IS DISTINCT FROM (OLD.tenant_id,OLD.client_id,OLD.kind,OLD.title,OLD.schema_snapshot) THEN RAISE EXCEPTION 'immutable template snapshot'; END IF;
  IF (OLD.source_document_version_id IS NOT NULL OR OLD.status<>'DRAFT') AND (NEW.source_document_version_id,NEW.source_hash) IS DISTINCT FROM (OLD.source_document_version_id,OLD.source_hash) THEN RAISE EXCEPTION 'immutable original snapshot'; END IF;
  IF NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'invalid revision'; END IF;
  IF OLD.status NOT IN ('DRAFT','RETURNED') AND NEW.answers IS DISTINCT FROM OLD.answers THEN RAISE EXCEPTION 'submitted answers are immutable'; END IF;
 END IF;
 IF app.current_actor_type()='CLIENT_CONTACT' THEN
  IF NEW.status NOT IN ('DRAFT','SUBMITTED') THEN RAISE EXCEPTION 'staff review required'; END IF;
  IF TG_OP='INSERT' AND (NEW.reviewed_by_staff IS NOT NULL OR NEW.review_note IS NOT NULL) THEN RAISE EXCEPTION 'staff review required'; END IF;
  IF TG_OP='UPDATE' AND (NEW.reviewed_by_staff,NEW.review_note) IS DISTINCT FROM (OLD.reviewed_by_staff,OLD.review_note) AND NOT (NEW.reviewed_by_staff IS NULL AND NEW.review_note IS NULL AND (OLD.status IN('DRAFT','RETURNED') OR NEW.external_document_version_id IS DISTINCT FROM OLD.external_document_version_id)) THEN RAISE EXCEPTION 'staff review required'; END IF;
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.guard_assistance_external_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
DECLARE gueltig BOOLEAN;
BEGIN
 IF TG_OP='UPDATE' AND app.gwg_vernichtung_loest_verweis(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 -- Nach der Vernichtung der Fassung bleibt ihre Prüfsumme stehen.
 IF (NEW.external_document_version_id IS NULL)<>(NEW.external_document_hash IS NULL)
  AND NOT (TG_OP='UPDATE' AND NEW.external_document_version_id IS NULL AND OLD.external_document_version_id IS NULL AND NEW.external_document_hash IS NOT DISTINCT FROM OLD.external_document_hash) THEN RAISE EXCEPTION 'incomplete external document'; END IF;
 IF NEW.external_document_version_id IS NOT NULL THEN
  EXECUTE format($q$SELECT EXISTS(
    SELECT 1 FROM %1$I.document_version v JOIN %1$I.document d ON d.id=v.document_id
     WHERE v.id=$1 AND d.tenant_id=$2 AND d.client_id=$3 AND d.deleted_at IS NULL AND d.gwg_destroyed_at IS NULL AND d.gwg_destruction_requested_at IS NULL
       AND d.classification NOT IN('GWG_EVIDENCE','STAFF_PRIVATE','PERSONNEL') AND NOT d.requires_payroll_access
       AND COALESCE(v.mime_type,d.mime_type)='application/vnd.openxmlformats-officedocument.wordprocessingml.document'
       AND v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL AND encode(v.sha256,'hex')=$4
       AND (app.current_actor_type()<>'CLIENT_CONTACT' OR d.shared_with_client_at IS NOT NULL))$q$, app.read_schema())
   INTO gueltig USING NEW.external_document_version_id, NEW.tenant_id, NEW.client_id, NEW.external_document_hash;
  IF NEW.kind<>'PROCEDURE' OR NOT gueltig THEN RAISE EXCEPTION 'invalid external Word version'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.external_document_version_id,NEW.external_document_hash) IS DISTINCT FROM (OLD.external_document_version_id,OLD.external_document_hash) THEN
  IF NEW.external_document_version_id IS NULL OR NEW.status<>'SUBMITTED' OR NEW.reviewed_by_staff IS NOT NULL OR NEW.review_note IS NOT NULL THEN RAISE EXCEPTION 'external Word requires fresh review'; END IF;
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.guard_fibu_document_reference_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001: Eine Bindung an fibu ist der Anker der Lösch-,
  -- Versions- und Umklassifizierungssperre und der Idempotenz der Abholung
  -- (eine Bindung je Abholung, auch freigegeben). Sie wird deshalb nie
  -- gelöscht, nur freigegeben. Die App-Rolle hat ohnehin kein DELETE; dieser
  -- Trigger hält die Regel für jede Rolle. Ausnahmen sind die Kaskade beim
  -- Löschen des Tenants (der Tenant ist dann nicht mehr sichtbar) und
  -- freigegebene Bindungen eines GwG-Belegs in seiner Vernichtung durch
  -- app.destroy_gwg_document_versions (GWG-RETENTION-DESTRUCTION-001).
  IF NOT EXISTS (SELECT 1 FROM public.tenant t WHERE t.id = OLD.tenant_id) THEN
    RETURN OLD;
  END IF;
  IF OLD.released_at IS NOT NULL
     AND current_setting('app.gwg_destroy_document_id', TRUE) = OLD.document_id::text
     AND CURRENT_USER = (
       SELECT pg_get_userbyid(p.proowner)
         FROM pg_catalog.pg_proc p
        WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_document_versions(uuid)')
     ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'fibu_document_reference: eine Bindung wird nie gelöscht, nur freigegeben'
    USING ERRCODE = 'restrict_violation';
END
$function$;

COMMIT;
