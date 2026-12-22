-- Fachkatalog: DOC-VERSION-IMMUTABILITY-001
-- Dateityp je Dokumentversion.
--
-- Bisher stand der Dateityp nur am Dokument und stammte aus der ersten Fassung.
-- Wurde eine PDF als Fassung 2 zu einem Word-Dokument hochgeladen, lieferten
-- Vorschau, Download, Belegexport und Ausweisprüfung sie weiter als Word-Datei.
-- document_version.mime_type hält den beim Upload erkannten Typ genau dieser
-- Bytes fest. NULL (Bestand) heißt: Es gilt der Typ des Dokuments, also der Typ
-- der ersten Fassung. Der Worker-Job document-version-mime-backfill trägt den
-- Typ bei Bestandsdokumenten mit mehreren Fassungen aus den gespeicherten Bytes
-- nach.
--
-- 1. Der Typ gehört zur Fassung: Ein gesetzter Wert ist unveränderlich; ein
--    fehlender Wert darf nur vom System (Nachtrag) ergänzt werden.
-- 2. block_version_during_gwg_destruction sperrt jede Änderung an Versionen
--    zugeordneter GwG-Belege. Der reine Nachtrag des Typs (NULL -> Wert, alle
--    übrigen Spalten unverändert) ändert den Beweisinhalt nicht und bleibt
--    möglich; Bytes, Hash, Speicherort und Scanstatus bleiben gesperrt.
-- 3. Externe Word-Fassungen der Mandantenassistenz prüft die Datenbank am Typ
--    der gebundenen Fassung statt am Typ der ersten Fassung.
--
-- Aufwand beim Deploy: Spalte ohne Default, reine Katalogänderung.
BEGIN;

ALTER TABLE public.document_version
  ADD COLUMN mime_type TEXT;

COMMENT ON COLUMN public.document_version.mime_type IS
  'Dateityp genau dieser Fassung (beim Upload erkannt); NULL = Bestand, es gilt document.mime_type.';

CREATE OR REPLACE FUNCTION app.protect_document_version_mime_type()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  IF NEW.mime_type IS NOT DISTINCT FROM OLD.mime_type THEN
    RETURN NEW;
  END IF;
  IF OLD.mime_type IS NOT NULL THEN
    RAISE EXCEPTION 'Der Dateityp einer Dokumentversion ist unveraenderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF app.current_actor_type() IS DISTINCT FROM 'SYSTEM' THEN
    RAISE EXCEPTION 'Den Dateityp einer Bestandsversion ergaenzt nur der Systemnachtrag.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER document_version_mime_type_protect
  BEFORE UPDATE OF mime_type ON public.document_version
  FOR EACH ROW EXECUTE FUNCTION app.protect_document_version_mime_type();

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
BEGIN
  -- Nachtrag des Dateityps: keine Aenderung am Beweisinhalt. Wer ihn setzen darf,
  -- prueft document_version_mime_type_protect.
  IF TG_OP = 'UPDATE' THEN
    IF OLD."mime_type" IS NULL
       AND NEW."mime_type" IS NOT NULL
       AND (to_jsonb(NEW) - 'mime_type') = (to_jsonb(OLD) - 'mime_type') THEN
      RETURN NEW;
    END IF;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    old_document := OLD."document_id";
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_document := NEW."document_id";
  END IF;
  target_document := COALESCE(new_document, old_document);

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

  IF EXISTS (
    SELECT 1
      FROM public."gwg_id_document" gid
      JOIN public."gwg_check" gc ON gc."id" = gid."gwg_check_id"
      JOIN public."tenant" t ON t."id" = gc."tenant_id"
     WHERE gid."document_id" = old_document OR gid."document_id" = new_document
  ) AND NOT authorized_delete THEN
    RAISE EXCEPTION 'Zugeordneter GwG-Beweisinhalt ist unveraenderlich; neues Dokument anlegen und erneut zuordnen.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."document" d
     WHERE (d."id" = old_document OR d."id" = new_document)
       AND d."gwg_destruction_requested_at" IS NOT NULL
  ) AND NOT authorized_delete THEN
    RAISE EXCEPTION 'GwG-Dokument befindet sich in Vernichtung; neue Version nicht zulässig.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION app.guard_assistance_external_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
BEGIN
 IF (NEW.external_document_version_id IS NULL)<>(NEW.external_document_hash IS NULL) THEN RAISE EXCEPTION 'incomplete external document'; END IF;
 IF NEW.external_document_version_id IS NOT NULL AND (NEW.kind<>'PROCEDURE' OR NOT EXISTS(SELECT 1 FROM document_version v JOIN document d ON d.id=v.document_id WHERE v.id=NEW.external_document_version_id AND d.tenant_id=NEW.tenant_id AND d.client_id=NEW.client_id AND d.deleted_at IS NULL AND d.gwg_destroyed_at IS NULL AND d.gwg_destruction_requested_at IS NULL AND d.classification NOT IN('GWG_EVIDENCE','STAFF_PRIVATE','PERSONNEL') AND (to_jsonb(d)->>'requires_payroll_access') IS DISTINCT FROM 'true' AND COALESCE(v.mime_type,d.mime_type)='application/vnd.openxmlformats-officedocument.wordprocessingml.document' AND v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL AND encode(v.sha256,'hex')=NEW.external_document_hash AND (app.current_actor_type()<>'CLIENT_CONTACT' OR d.shared_with_client_at IS NOT NULL))) THEN RAISE EXCEPTION 'invalid external Word version'; END IF;
 IF TG_OP='UPDATE' AND (NEW.external_document_version_id,NEW.external_document_hash) IS DISTINCT FROM (OLD.external_document_version_id,OLD.external_document_hash) THEN
  IF NEW.external_document_version_id IS NULL OR NEW.status<>'SUBMITTED' OR NEW.reviewed_by_staff IS NOT NULL OR NEW.review_note IS NOT NULL THEN RAISE EXCEPTION 'external Word requires fresh review'; END IF;
 END IF;
 RETURN NEW;
END $function$;

COMMIT;
