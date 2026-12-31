-- ACCESS-TENANT-RLS-001 / GWG-ACTIVATION-GATE-001.
--
-- Dokument, Rechnung und Anforderung verlangen einen aktiven Mandanten; Mandatsartefakt,
-- Mandatsstruktur, Übergabe, VDB-Vermerk und Personenanker einen nicht anonymisierten.
-- Gegen eine gleichzeitige Anonymisierung oder ein Mandatsende trug das nur, weil der
-- Paar-Trigger den Mandanten vorher sperrte. Er entfällt mit der nächsten Migration, und
-- der Fremdschlüssel sperrt erst nach den BEFORE-Triggern. Deshalb sperren die sechs
-- Funktionen jetzt selbst, in derselben Stärke (FOR KEY SHARE).
--
-- Die Sperre läuft als Eigentümer, weil sie unter RLS sonst das Änderungsrecht am
-- Mandanten verlangte. Den Stand liest weiterhin der Aufrufer. Sieht er den Mandanten
-- nicht, meldet die Prüfung eine fehlende Referenz (23503) statt „nicht aktiv“; ob es
-- den Mandanten gibt, bleibt offen. Neu gesperrt wird auch der verknüpfte Mandant eines
-- Strukturknotens. Meldungen und SQLSTATE für einen sichtbaren Mandanten bleiben.
--
-- Erzeugt mit `pnpm db:sql:migration` aus packages/db/prisma/sql
-- (docs/development/kanonische-sql-quellen.md):
--   geändert: functions/app.enforce_client_active_for_document().sql
--   geändert: functions/app.enforce_client_active_for_invoice().sql
--   geändert: functions/app.enforce_client_active_for_request().sql
--   geändert: functions/app.guard_mandate_artifact().sql
--   neu:      functions/app.lock_own_client(uuid,uuid).sql
--   neu:      functions/app.lock_referenced_client(uuid,uuid,text).sql
--   geändert: functions/app.mandate_expansion_scope().sql
--   geändert: functions/app.validate_gwg_person_anchor().sql
BEGIN;

CREATE OR REPLACE FUNCTION app.enforce_client_active_for_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  aktiv BOOLEAN;
BEGIN
  IF NEW.client_id IS NOT NULL THEN
    PERFORM app.lock_referenced_client(NEW.tenant_id, NEW.client_id, TG_TABLE_NAME);

    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.client WHERE id = $1 AND allow_active)',
                   app.read_schema())
      INTO aktiv USING NEW.client_id;
    IF aktiv THEN
      RETURN NEW;
    END IF;

    IF NEW.classification = 'GWG_EVIDENCE'::public.document_classification THEN
      IF EXISTS (
        SELECT 1 FROM public.gwg_onboarding_invite inv
         WHERE inv.tenant_id = NEW.tenant_id
           AND inv.client_id = NEW.client_id
           AND inv.status IN ('PENDING', 'STARTED')
           AND inv.expires_at > now()
      ) THEN
        RETURN NEW;
      END IF;

      IF app.current_actor_type() IN ('STAFF', 'SYSTEM') AND EXISTS (
        SELECT 1 FROM public.gwg_check gc
         WHERE gc.tenant_id = NEW.tenant_id
           AND gc.client_id = NEW.client_id
           AND gc.status IN ('DRAFT', 'IN_REVIEW')
           AND gc.destroyed_at IS NULL
      ) THEN
        RETURN NEW;
      END IF;
    END IF;

    RAISE EXCEPTION 'Mandant % ist nicht aktiv (GwG-Schranke). Dokumentenanlage abgewiesen.', NEW.client_id
      USING ERRCODE = 'check_violation',
            HINT = 'Nur GWG_EVIDENCE ist bei aktiver Einladung oder offener Staff-Prüfung vor Aktivierung zulässig.';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.enforce_client_active_for_invoice()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
    PERFORM app.lock_referenced_client(NEW.tenant_id, NEW.client_id, TG_TABLE_NAME);

    IF NOT EXISTS (
        SELECT 1 FROM public.client c
        WHERE c.id = NEW.client_id AND c.allow_active = TRUE
    ) THEN
        RAISE EXCEPTION 'Mandant % ist nicht aktiv (GwG-Schranke). Rechnungsanlage abgewiesen.',
            NEW.client_id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.enforce_client_active_for_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
    PERFORM app.lock_referenced_client(NEW.tenant_id, NEW.client_id, TG_TABLE_NAME);

    IF NOT EXISTS (
        SELECT 1 FROM public.client c
        WHERE c.id = NEW.client_id AND c.allow_active = TRUE
    ) THEN
        RAISE EXCEPTION 'Mandant % ist nicht aktiv (GwG-Schranke). Anforderung abgewiesen.',
            NEW.client_id
            USING ERRCODE = 'check_violation', HINT = 'Mandant muss verifiziert sein (Iter. 4: gwg_check.status = VERIFIED).';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.guard_mandate_artifact()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.document_version_id IS DISTINCT FROM OLD.document_version_id OR NEW.document_id IS DISTINCT FROM OLD.document_id) AND pg_trigger_depth()>1 AND (NEW.document_version_id IS NULL OR NEW.document_id IS NULL) AND (to_jsonb(NEW)-'document_version_id'-'document_id')=(to_jsonb(OLD)-'document_version_id'-'document_id') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' OR ROW(NEW.tenant_id,NEW.client_id) IS DISTINCT FROM ROW(OLD.tenant_id,OLD.client_id) THEN PERFORM app.lock_referenced_client(NEW.tenant_id,NEW.client_id,TG_TABLE_NAME); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.client WHERE id=NEW.client_id AND tenant_id=NEW.tenant_id AND anonymized_at IS NULL) THEN RAISE EXCEPTION 'invalid artifact mandate'; END IF;
 IF NEW.structure_version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.mandate_structure_version WHERE id=NEW.structure_version_id AND tenant_id=NEW.tenant_id AND client_id=NEW.client_id) THEN RAISE EXCEPTION 'invalid structure artifact'; END IF;
 IF NEW.offboarding_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.mandate_offboarding WHERE id=NEW.offboarding_id AND tenant_id=NEW.tenant_id AND client_id=NEW.client_id AND length(recipient)>=10) THEN RAISE EXCEPTION 'invalid handover artifact'; END IF;
 IF TG_OP='UPDATE' THEN
  IF (to_jsonb(NEW)-'status'-'document_id'-'document_version_id'-'output_hash'-'completed_at') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'document_id'-'document_version_id'-'output_hash'-'completed_at') THEN RAISE EXCEPTION 'immutable artifact identity'; END IF;
  IF NOT ((OLD.status='RESERVED' AND NEW.status='PENDING') OR (OLD.status='PENDING' AND NEW.status='READY' AND NEW.document_id=OLD.document_id AND NEW.document_version_id=OLD.document_version_id AND NEW.output_hash=OLD.output_hash)) THEN RAISE EXCEPTION 'invalid artifact transition'; END IF;
 END IF;
 IF NEW.document_version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.document_version v JOIN public.document d ON d.id=v.document_id WHERE v.id=NEW.document_version_id AND d.id=NEW.document_id AND d.tenant_id=NEW.tenant_id AND d.client_id=NEW.client_id AND d.classification::text=NEW.classification AND encode(v.sha256,'hex')=NEW.output_hash AND d.shared_with_client_at IS NULL AND ((to_jsonb(d)->>'requires_payroll_access')::boolean IS NOT DISTINCT FROM NEW.requires_payroll_access) AND (NEW.status<>'READY' OR (v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL))) THEN RAISE EXCEPTION 'invalid artifact document'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.lock_own_client(p_tenant_id uuid, p_client_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Eine Zeilensperre verlangt unter RLS das Änderungsrecht am Mandanten; ohne es fehlt
  -- die Zeile ohne Fehler. Deshalb läuft die Sperre hier als Eigentümer. Die Funktion
  -- meldet nichts, auch nicht, ob es den Mandanten gibt. Direkt aufgerufen sperrt sie nichts:
  -- Sonst hielte ein übernommenes Portal jeden Mandanten fest, dessen Kennung es kennt.
  IF pg_trigger_depth() = 0 THEN RETURN; END IF;
  PERFORM 1
     FROM public.client c
    WHERE c.tenant_id = p_tenant_id
      AND c.id = p_client_id
      AND c.tenant_id = app.current_tenant_id()
      FOR KEY SHARE;
END;
$function$;
REVOKE ALL ON FUNCTION app.lock_own_client(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_own_client(uuid, uuid) TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.lock_referenced_client(p_tenant_id uuid, p_client_id uuid, p_table text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- Der Fremdschlüssel sperrt den Mandanten erst nach den BEFORE-Triggern. Eine Prüfung
  -- von allow_active oder anonymized_at im Trigger braucht die Sperre vorher, sonst
  -- ändert sich der Stand bis zum Commit unbemerkt. FOR KEY SHARE wartet auf FOR UPDATE
  -- (Anonymisierung, Mandatsende) und lässt gewöhnliche Änderungen am Mandanten zu.
  IF row_security_active('public.client') THEN
    PERFORM app.lock_own_client(p_tenant_id, p_client_id);
  ELSE
    PERFORM 1
       FROM public.client c
      WHERE c.tenant_id = p_tenant_id AND c.id = p_client_id
        FOR KEY SHARE;
  END IF;

  -- Mit den Rechten des Aufrufers: Ein gesperrter und ein fremder Mandant sehen aus
  -- wie einer, den es nicht gibt.
  PERFORM 1 FROM public.client c WHERE c.tenant_id = p_tenant_id AND c.id = p_client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mandant der referenzierten client_id ist im aktuellen DB-Scope nicht vorhanden (%).', p_table
      USING ERRCODE = 'foreign_key_violation';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION app.lock_referenced_client(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_referenced_client(uuid, uuid, text) TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.mandate_expansion_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE scope_client UUID; scope_tenant UUID;
BEGIN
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

CREATE OR REPLACE FUNCTION app.validate_gwg_person_anchor()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.tenant_id,NEW.client_id,NEW.natural_client_id) IS DISTINCT FROM ROW(OLD.tenant_id,OLD.client_id,OLD.natural_client_id) THEN
   RAISE EXCEPTION 'Person anchor scope is immutable';
  END IF;
 ELSE
  PERFORM app.lock_referenced_client(NEW.tenant_id,NEW.client_id,TG_TABLE_NAME);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.client c WHERE c.id=NEW.client_id AND c.tenant_id=NEW.tenant_id AND c.anonymized_at IS NULL) THEN
   RAISE EXCEPTION 'Invalid person anchor scope';
 END IF;
 RETURN NEW;
END $function$;

COMMIT;
