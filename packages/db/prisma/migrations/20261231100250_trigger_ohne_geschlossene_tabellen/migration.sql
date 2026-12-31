-- ACCESS-TENANT-RLS-001: Trigger lesen Tabellen, die dem Portal verschlossen sind, nur dort,
-- wo der Weg sie braucht.
--
-- PostgreSQL prüft das Leserecht für alle Tabellen einer Anweisung vor ihrer Ausführung, auch
-- für eine Unterabfrage, die eine Bedingung davor schon überflüssig macht. Drei Trigger fragten
-- so bei jedem Upload des Portals GwG-Zuordnungen, Einladungen oder Lohnexporte ab. Das Ergebnis
-- ändert sich für keine Rolle: Mit RLS liefern gwg_beleg_zuordnung und gwg_beleg_sperre bereits
-- alle Zuordnungen der Kanzlei, ohne RLS lesen die Trigger weiter selbst.
--
-- Die Prüfungen des Assistenten wandelten das ganze Dokument in jsonb um, damit sie auch ohne
-- die Spalte requires_payroll_access liefen. Es gibt sie seit langem; jetzt lesen sie nur sie.
--
-- DOC-RETENTION-CLASS-001, CLIENT-ASSISTANCE-001: Eine Ausgabe des Assistenten nimmt nur ein
-- Dokument der Klasse auf, die zur Art des Vorgangs gehört. Der Kontakt nannte sie bisher selbst
-- und konnte so acht statt zehn Jahre wählen.
BEGIN;

CREATE OR REPLACE FUNCTION app.guard_gwg_document_invite_and_claim()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  authorized_finalization BOOLEAN := FALSE;
  zuordnung RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD."gwg_destruction_requested_at" IS NOT NULL OR OLD."gwg_destroyed_at" IS NOT NULL)
       AND EXISTS (SELECT 1 FROM "tenant" t WHERE t."id" = OLD."tenant_id")
    THEN
      RAISE EXCEPTION 'GwG-Vernichtungsclaim/-nachweis darf nicht hart gelöscht werden.'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW."gwg_onboarding_invite_id" IS NOT NULL
     AND NEW."classification" <> 'GWG_EVIDENCE'
  THEN
    RAISE EXCEPTION 'Dokumente aus einem GwG-Invite müssen als GWG_EVIDENCE klassifiziert sein.'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Eigene Anweisung: PL/pgSQL prüft das Leserecht aller Tabellen eines Ausdrucks, auch
  -- wenn die Bedingung davor schon entscheidet. Das Portal darf die Einladungen nicht lesen.
  IF NEW."gwg_onboarding_invite_id" IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM "gwg_onboarding_invite" inv
       WHERE inv."id" = NEW."gwg_onboarding_invite_id"
         AND inv."tenant_id" = NEW."tenant_id"
         AND inv."client_id" = NEW."client_id"
    ) THEN
      RAISE EXCEPTION 'GwG-Invite gehört nicht zu Tenant und Mandant des Dokuments.'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;

  -- Die Vorwärtsprüfung am gwg_id_document schützt nur das Anlegen der
  -- Relation. Ohne diese Rückwärtsprüfung könnte ein bereits verknüpfter
  -- Beleg anschließend umklassifiziert oder in einen anderen Mandanten-/
  -- Tenant-Scope verschoben werden.
  -- Verborgene Zuordnungen der eigenen Kanzlei zählen mit. Ohne RLS (Owner, Wartung ohne
  -- Mandantenkontext) kommen die übrigen dazu.
  SELECT * INTO zuordnung
    FROM app.gwg_beleg_zuordnung(
      CASE WHEN TG_OP = 'UPDATE' THEN OLD."id" END, NEW."tenant_id", NEW."client_id"
    );
  IF TG_OP = 'UPDATE' AND NOT row_security_active('public.gwg_id_document') THEN
    SELECT zuordnung.zugeordnet OR count(*) > 0 AS zugeordnet,
           zuordnung.anderer_mandant OR COALESCE(bool_or(
             NEW."tenant_id" IS DISTINCT FROM gc."tenant_id"
             OR NEW."client_id" IS DISTINCT FROM gc."client_id"), FALSE) AS anderer_mandant
      INTO zuordnung
      FROM "gwg_id_document" gid
      JOIN "gwg_check" gc ON gc."id" = gid."gwg_check_id"
     WHERE gid."document_id" = OLD."id";
  END IF;
  IF TG_OP = 'UPDATE' AND ((zuordnung.zugeordnet AND NEW."classification" <> 'GWG_EVIDENCE')
    OR zuordnung.anderer_mandant) THEN
    RAISE EXCEPTION 'Verknüpfter GwG-Beleg darf Klassifikation oder Tenant-/Mandanten-Scope nicht verlassen.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    authorized_finalization := COALESCE((
      current_setting('app.gwg_destroy_document_id', TRUE) = OLD."id"::TEXT
      AND CURRENT_USER = (
        SELECT pg_get_userbyid(p.proowner)
          FROM pg_catalog.pg_proc p
         WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_document_versions(uuid)')
      )
    ), FALSE);
  END IF;

  -- Ein bereits zugeordneter GwG-Beleg ist nicht nur inhaltlich, sondern auch
  -- in seiner Sichtbarkeit Teil des Pruefungs-Snapshots. Die Dokumentzeile ist
  -- beim UPDATE bereits exklusiv gesperrt; der Gegen-Guard am
  -- gwg_id_document nimmt dieselbe Zeile FOR SHARE. Dadurch serialisieren
  -- Zuordnung und Soft-Delete in beide Richtungen race-sicher. Das
  -- Wiederherstellen eines inkonsistenten Legacy-Altbestands bleibt erlaubt.
  IF TG_OP = 'UPDATE'
     AND OLD."deleted_at" IS NULL
     AND NEW."deleted_at" IS NOT NULL
     AND NOT authorized_finalization
     AND zuordnung.zugeordnet
  THEN
    RAISE EXCEPTION 'Zugeordneter GwG-Beleg darf nicht ausgeblendet werden; kontrollierte GwG-Vernichtung verwenden.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD."gwg_destruction_requested_at" IS NOT NULL
     AND OLD."gwg_destroyed_at" IS NULL
     AND (
       NEW."gwg_destruction_requested_at" IS DISTINCT FROM OLD."gwg_destruction_requested_at"
       OR NEW."gwg_destruction_requested_by" IS DISTINCT FROM OLD."gwg_destruction_requested_by"
       OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
       OR NEW."client_id" IS DISTINCT FROM OLD."client_id"
       OR NEW."classification" IS DISTINCT FROM OLD."classification"
       OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
       OR NEW."retention_until" IS DISTINCT FROM OLD."retention_until"
       OR NEW."gwg_onboarding_invite_id" IS DISTINCT FROM OLD."gwg_onboarding_invite_id"
       OR (
         (
           NEW."deleted_at" IS DISTINCT FROM OLD."deleted_at"
           OR NEW."gwg_destroyed_at" IS DISTINCT FROM OLD."gwg_destroyed_at"
         )
         AND NOT authorized_finalization
       )
     )
  THEN
    RAISE EXCEPTION 'Vorgemerkter GwG-Vernichtungsclaim ist irreversibel.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD."gwg_destroyed_at" IS NOT NULL
     AND (to_jsonb(NEW) - 'updated_at' - 'folder_id')
         IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at' - 'folder_id')
  THEN
    RAISE EXCEPTION 'Endgültig vernichteter GwG-Beleg ist bis auf Ablageordner und updated_at unveränderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.block_version_during_gwg_destruction()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  old_document UUID;
  new_document UUID;
  target_document UUID;
  authorized_delete BOOLEAN := FALSE;
  protected_copy BOOLEAN := FALSE;
  beleg RECORD;
BEGIN
  -- Nachtrag des Dateityps: keine Aenderung am Beweisinhalt. Wer ihn setzen darf,
  -- prueft document_version_mime_type_protect.
  IF TG_OP = 'UPDATE' THEN
    IF OLD."mime_type" IS NULL
       AND NEW."mime_type" IS NOT NULL
       AND (to_jsonb(NEW) - 'mime_type') = (to_jsonb(OLD) - 'mime_type') THEN
      RETURN NEW;
    END IF;
    -- Hoeherstufung: dieselben Bytes als geschuetzte Kopie mit eigener Objektversion.
    protected_copy := NOT OLD."immutable" AND NEW."immutable"
      AND btrim(COALESCE(NEW."storage_version_id", '')) <> ''
      AND (to_jsonb(NEW) - ARRAY['storage_bucket','storage_key','storage_version_id','immutable'])
        = (to_jsonb(OLD) - ARRAY['storage_bucket','storage_key','storage_version_id','immutable']);
  END IF;

  IF TG_OP <> 'INSERT' THEN
    old_document := OLD."document_id";
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_document := NEW."document_id";
  END IF;
  target_document := COALESCE(new_document, old_document);

  -- Verborgene Belege und Zuordnungen der eigenen Kanzlei zählen mit. Ohne RLS (Owner,
  -- Wartung ohne Mandantenkontext) kommen unten die übrigen dazu.
  SELECT * INTO beleg FROM app.gwg_beleg_sperre(old_document, new_document);
  PERFORM d."id"
    FROM public."document" d
   WHERE d."id" = old_document OR d."id" = new_document
   ORDER BY d."id"
   FOR UPDATE;

  IF TG_OP = 'DELETE' THEN
    authorized_delete := COALESCE((
      (
        current_setting('app.gwg_destroy_document_id', TRUE) = target_document::TEXT
        AND CURRENT_USER = (
          SELECT pg_get_userbyid(p.proowner)
            FROM pg_catalog.pg_proc p
           WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_document_versions(uuid)')
        )
      ) OR (
        current_setting('app.gwg_discard_document_id', TRUE) = target_document::TEXT
        AND CURRENT_USER = (
          SELECT pg_get_userbyid(p.proowner)
            FROM pg_catalog.pg_proc p
           WHERE p.oid = pg_catalog.to_regprocedure(
             'app.discard_open_gwg_onboarding_document(uuid,uuid)'
           )
        )
      )
    ), FALSE);
  END IF;

  -- Eigene Anweisung: Das Portal darf die Zuordnungen nicht lesen, auch nicht als Teil eines
  -- Ausdrucks, der schon vorher entschieden ist.
  IF NOT beleg.zugeordnet AND NOT row_security_active('public.gwg_id_document') THEN
    beleg.zugeordnet := EXISTS (
      SELECT 1
        FROM public."gwg_id_document" gid
        JOIN public."gwg_check" gc ON gc."id" = gid."gwg_check_id"
        JOIN public."tenant" t ON t."id" = gc."tenant_id"
       WHERE gid."document_id" = old_document OR gid."document_id" = new_document
    );
  END IF;
  IF beleg.zugeordnet AND NOT authorized_delete AND NOT protected_copy THEN
    RAISE EXCEPTION 'Zugeordneter GwG-Beweisinhalt ist unveraenderlich; neues Dokument anlegen und erneut zuordnen.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF (beleg.vorgemerkt OR EXISTS (
    SELECT 1 FROM public."document" d
     WHERE (d."id" = old_document OR d."id" = new_document)
       AND d."gwg_destruction_requested_at" IS NOT NULL
  )) AND NOT authorized_delete THEN
    RAISE EXCEPTION 'GwG-Dokument befindet sich in Vernichtung; neue Version nicht zulässig.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION app.payroll_guard_submission()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE i RECORD;
BEGIN
 IF TG_TABLE_NAME='payroll_intake' THEN
  IF OLD.employer_confirmed_at IS NOT NULL AND
    ROW(NEW.employer_answers,NEW.employer_confirmed_at) IS DISTINCT FROM ROW(OLD.employer_answers,OLD.employer_confirmed_at) AND
    NOT (app.current_actor_type()='STAFF' AND NEW.status='RETURNED' AND NEW.employer_confirmed_at IS NULL AND NEW.employer_answers=OLD.employer_answers)
    THEN RAISE EXCEPTION 'Confirmed employer part requires staff return'; END IF;
 ELSE
  PERFORM 1 FROM public.payroll_intake WHERE id=NEW.intake_id FOR UPDATE;
  -- Ergebnis der Virenprüfung: Es muss auch ankommen, wenn der Fall inzwischen abgelaufen ist.
  IF TG_OP='UPDATE' AND NEW.audience<>'STAFF' AND app.current_actor_type()='SYSTEM' THEN RETURN NEW; END IF;
  EXECUTE format('SELECT * FROM %I.payroll_intake WHERE id=$1', app.read_schema()) INTO i USING NEW.intake_id;
  IF i.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'Payroll intake revoked'; END IF;
  IF NEW.audience='STAFF' AND i.status='REVIEWED' THEN
   IF NEW.revision<>i.revision THEN RAISE EXCEPTION 'Reviewed payroll revision changed'; END IF;
   IF TG_OP='UPDATE' AND NOT EXISTS(SELECT 1 FROM public.payroll_export e WHERE e.attachment_id=NEW.id AND e.intake_id=i.id AND e.revision=i.revision AND e.kind IN ('PDF','ZIP') AND e.status='PENDING') THEN RAISE EXCEPTION 'Reviewed upload requires a bound export'; END IF;
  ELSIF TG_OP='UPDATE' AND NEW.audience='STAFF' AND i.status='SUBMITTED' THEN
   -- Begonnene Kanzleianlage: abschließen, bevor die Prüfung abgeschlossen wird. Eine Datei des
   -- Exports nicht. Eigene Anweisung, weil das Portal die Exporte nicht lesen darf.
   IF EXISTS(SELECT 1 FROM public.payroll_export e WHERE e.attachment_id=NEW.id) THEN
    RAISE EXCEPTION 'Payroll part not open for upload'; END IF;
  ELSE
   IF i.status NOT IN ('DRAFT','RETURNED') OR i.expires_at<=CURRENT_TIMESTAMP
     OR (NEW.audience='EMPLOYER' AND i.employer_confirmed_at IS NOT NULL)
     OR (NEW.audience='EMPLOYEE' AND i.employee_submitted_at IS NOT NULL)
     THEN RAISE EXCEPTION 'Payroll part not open for upload'; END IF;
  END IF;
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
 IF (NEW.external_document_version_id IS NULL)<>(NEW.external_document_hash IS NULL) THEN RAISE EXCEPTION 'incomplete external document'; END IF;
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

CREATE OR REPLACE FUNCTION app.guard_assistance_revision_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
DECLARE c RECORD;
BEGIN
 EXECUTE format('SELECT * FROM %I.client_assistance_case WHERE id=$1', app.read_schema()) INTO c USING NEW.case_id;
 IF c.id IS NULL OR NEW.revision<>c.revision OR NEW.answers IS DISTINCT FROM c.answers OR NEW.status<>c.status OR NEW.actor_id IS DISTINCT FROM app.current_actor_id() OR NEW.actor_type IS DISTINCT FROM app.current_actor_type() THEN RAISE EXCEPTION 'invalid revision event'; END IF;
 IF NEW.snapshot_hash !~ '^[0-9a-f]{64}$' OR NEW.snapshot->>'caseId' IS DISTINCT FROM c.id::text OR NEW.snapshot->>'kind' IS DISTINCT FROM c.kind OR NEW.snapshot->>'status' IS DISTINCT FROM c.status OR (NEW.snapshot->>'revision')::integer IS DISTINCT FROM c.revision OR NEW.snapshot->'answers' IS DISTINCT FROM c.answers OR NEW.snapshot->'schema' IS DISTINCT FROM c.schema_snapshot THEN RAISE EXCEPTION 'invalid revision snapshot'; END IF;
 IF NEW.source_version_id IS DISTINCT FROM c.source_document_version_id OR NEW.external_version_id IS DISTINCT FROM c.external_document_version_id OR NEW.snapshot->>'sourceVersionId' IS DISTINCT FROM c.source_document_version_id::text OR NEW.snapshot->>'sourceHash' IS DISTINCT FROM c.source_hash OR NEW.snapshot->>'externalVersionId' IS DISTINCT FROM c.external_document_version_id::text OR NEW.snapshot->>'externalHash' IS DISTINCT FROM c.external_document_hash THEN RAISE EXCEPTION 'invalid source snapshot'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.guard_assistance_output()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
DECLARE c RECORD; r RECORD; klasse TEXT; gueltig BOOLEAN;
BEGIN
 EXECUTE format('SELECT * FROM %I.client_assistance_revision WHERE id=$1', app.read_schema()) INTO r USING NEW.revision_id;
 EXECUTE format('SELECT * FROM %I.client_assistance_case WHERE id=$1', app.read_schema()) INTO c USING r.case_id;
 IF c.id IS NULL OR NEW.snapshot_hash IS DISTINCT FROM r.snapshot_hash OR r.snapshot_hash='' THEN RAISE EXCEPTION 'invalid output snapshot'; END IF;
 IF TG_OP='INSERT' AND (NEW.created_by IS DISTINCT FROM app.current_actor_id() OR NEW.actor_type IS DISTINCT FROM app.current_actor_type()) THEN RAISE EXCEPTION 'invalid output actor'; END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.revision_id,NEW.format,NEW.generator_version,NEW.snapshot_hash,NEW.manifest,NEW.created_by,NEW.actor_type,NEW.created_at) IS DISTINCT FROM (OLD.revision_id,OLD.format,OLD.generator_version,OLD.snapshot_hash,OLD.manifest,OLD.created_by,OLD.actor_type,OLD.created_at) THEN RAISE EXCEPTION 'immutable output identity'; END IF;
  IF OLD.status='READY' OR (OLD.status='PENDING' AND (NEW.document_version_id,NEW.output_hash) IS DISTINCT FROM (OLD.document_version_id,OLD.output_hash)) OR NOT ((OLD.status='RESERVED' AND NEW.status='PENDING') OR (OLD.status='PENDING' AND NEW.status='READY')) THEN RAISE EXCEPTION 'invalid output transition'; END IF;
 END IF;
 IF NEW.document_version_id IS NOT NULL THEN
  -- DOC-RETENTION-CLASS-001: Nach der Klasse setzt der Worker das Ende der Aufbewahrung. Sie folgt
  -- der Art des Vorgangs, nicht der Angabe beim Anlegen des Dokuments; geprüft wird beim Binden.
  IF TG_OP='INSERT' OR OLD.document_version_id IS NULL THEN
   klasse := CASE c.kind WHEN 'PROCEDURE' THEN 'GOBD_TAX' ELSE 'GOBD_INVOICE' END;
  END IF;
  EXECUTE format($q$SELECT EXISTS(
    SELECT 1 FROM %1$I.document_version v JOIN %1$I.document d ON d.id=v.document_id
     WHERE v.id=$1 AND d.tenant_id=$2 AND d.client_id=$3 AND encode(v.sha256,'hex')=$4
       AND ($5<>'READY' OR (v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL))
       AND ($6 IS NULL OR d.classification::text=$6))$q$, app.read_schema())
   INTO gueltig USING NEW.document_version_id, c.tenant_id, c.client_id, NEW.output_hash, NEW.status, klasse;
  IF NOT gueltig THEN RAISE EXCEPTION 'invalid output document'; END IF;
 END IF;
 RETURN NEW;
END $function$;

COMMIT;
