-- GWG-SELF-ONBOARDING-001, DOC-UPLOAD-JOURNAL-001: Dateien der Selbstauskunft als Gast.
--
-- Hochladen, Verwerfen und Lesen einer Datei über den Token der Einladung. Die Dokumente bleiben
-- für den Gast geschlossen; er nennt nur Kennungen, die Datenbank prüft, ob sie zu seiner offenen
-- Einladung gehören. Ein Upload ist ungeprüft (PENDING), bis der Worker ihn erneut auf Viren
-- geprüft und mit Frist abgelegt hat; auch eine verworfene Datei löscht der Worker.
--
-- app.discard_open_gwg_onboarding_document und app.discard_failed_gwg_onboarding_upload
-- entfallen. Sie ließen jeden Systemkontext der Anwendung GwG-Belege löschen.
BEGIN;

-- Ordner des Mandanten, wie ensureGwgPersonFolderTx (server/gwg/document-folders.ts) ihn anlegt:
-- der Wurzelordner „GwG“ oder darin der einer Person.
CREATE FUNCTION app.gwg_ensure_folder(
  p_invite public.gwg_onboarding_invite,
  p_parent_id uuid,
  p_name text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_name TEXT := btrim(left(btrim(regexp_replace(p_name,
    '[\u0001-\u0020\u007f-\u00a0/\\\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+',
    ' ', 'g')), 180));
  v_ordner UUID;
BEGIN
  IF v_name = '' THEN v_name := 'Unbenannte Person'; END IF;
  INSERT INTO public.document_folder (tenant_id, client_id, parent_id, name, created_by_staff)
  VALUES (p_invite.tenant_id, p_invite.client_id, p_parent_id, v_name, p_invite.created_by_staff)
  ON CONFLICT DO NOTHING;
  SELECT ordner.id INTO v_ordner
    FROM public.document_folder ordner
   WHERE ordner.tenant_id = p_invite.tenant_id
     AND ordner.client_id = p_invite.client_id
     AND ordner.parent_id IS NOT DISTINCT FROM p_parent_id
     AND lower(ordner.name) = lower(v_name);
  IF v_ordner IS NULL THEN RAISE EXCEPTION 'GWG_DOCUMENT_FOLDER_CREATE_FAILED'; END IF;
  RETURN v_ordner;
END;
$function$;

-- Trägt einen Upload ein, dessen Datei im Eingang liegt, mit Protokoll und Zuordnung zur
-- Einladung. Kanzlei, Mandant, Klassifikation und Bucket stehen fest, der Schlüssel liegt im
-- GwG-Bereich der Kanzlei. Fassung im Speicher, Frist und Sperre trägt der Worker nach seiner
-- Prüfung ein. NULL, wenn die Einladung nicht mehr offen ist.
CREATE FUNCTION app.gwg_guest_upload(
  p_file_name text,
  p_mime_type text,
  p_reported_mime_type text,
  p_kind text,
  p_person_name text,
  p_storage_key text,
  p_sha256 bytea,
  p_size_bytes bigint,
  p_pdf_page_count integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_jetzt TIMESTAMP := clock_timestamp() AT TIME ZONE 'UTC';
  v_ordner UUID;
  v_dokument UUID;
  v_fassung UUID;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  IF COALESCE(length(p_file_name) NOT BETWEEN 1 AND 255
       OR length(p_mime_type) NOT BETWEEN 1 AND 100
       OR length(p_reported_mime_type) NOT BETWEEN 1 AND 100
       OR p_kind NOT IN ('ID_DOCUMENT', 'EXTRA')
       OR p_storage_key !~ ('^tenants/' || v_einladung.tenant_id::text
            || '/gwg/\d{4}/\d{2}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.bin$')
       OR octet_length(p_sha256) <> 32
       OR p_size_bytes NOT BETWEEN 1 AND 26214400, TRUE)
     OR length(p_person_name) > 200
     OR p_pdf_page_count < 1
     OR EXISTS (SELECT 1 FROM public.document_version fassung
                 WHERE fassung.storage_bucket = 'gwg' AND fassung.storage_key = p_storage_key)
     OR EXISTS (SELECT 1 FROM public.storage_orphan absicht
                 WHERE absicht.storage_bucket = 'gwg' AND absicht.storage_key = p_storage_key) THEN
    RAISE EXCEPTION 'Upload der GwG-Selbstauskunft ist nicht zulässig'
      USING ERRCODE = 'check_violation';
  END IF;

  v_ordner := app.gwg_ensure_folder(v_einladung, NULL, 'GwG');
  IF app.gwg_person_name(p_person_name) <> '' THEN
    v_ordner := app.gwg_ensure_folder(v_einladung, v_ordner, p_person_name);
  END IF;
  INSERT INTO public.document (
    tenant_id, client_id, title, classification, mime_type, folder_id,
    gwg_onboarding_invite_id, updated_at)
  VALUES (
    v_einladung.tenant_id, v_einladung.client_id, p_file_name, 'GWG_EVIDENCE', p_mime_type,
    v_ordner, v_einladung.id, v_jetzt)
  RETURNING id INTO v_dokument;
  INSERT INTO public.document_version (
    document_id, version_no, storage_bucket, storage_key, sha256, size_bytes, immutable,
    scan_status, mime_type, pdf_page_count, created_by_id)
  VALUES (
    v_dokument, 1, 'gwg', p_storage_key, p_sha256, p_size_bytes, FALSE,
    'PENDING', p_mime_type, p_pdf_page_count, v_einladung.created_by_staff)
  RETURNING id INTO v_fassung;

  PERFORM app.audit_append_guest(
    CASE p_kind WHEN 'ID_DOCUMENT' THEN 'gwg.onboarding.upload.id'
                ELSE 'gwg.onboarding.upload.extra' END,
    'document', v_dokument::text, NULL,
    jsonb_build_object('fileName', p_file_name, 'mimeType', p_reported_mime_type,
                       'inviteId', v_einladung.id, 'kind', p_kind));
  -- Die Zuordnung steht im Fremdschlüssel des Dokuments; die Liste ist nur noch für ein
  -- App-Rollback da.
  UPDATE public.gwg_onboarding_invite einladung
     SET uploaded_document_ids = einladung.uploaded_document_ids || jsonb_build_array(v_dokument),
         status = 'STARTED',
         updated_at = v_jetzt
   WHERE einladung.id = v_einladung.id;
  RETURN jsonb_build_object('documentId', v_dokument, 'versionId', v_fassung);
END;
$function$;

-- Verwirft einen noch nicht zugeordneten Upload. Die Datei geht ins Speicherjournal, auch wenn
-- der Worker sie noch nicht abgelegt hat: Er kann gerade dabei sein. GONE: schon verworfen;
-- BLOCKED: bereits zugeordnet oder ohne eindeutigen Speicherstand; CLOSED: Einladung nicht mehr
-- offen.
CREATE FUNCTION app.gwg_guest_discard(p_document_id uuid) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_dokument public.document;
  v_fassung public.document_version;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN 'CLOSED'; END IF;
  SELECT * INTO v_dokument
    FROM public.document dokument
   WHERE dokument.id = p_document_id
     AND dokument.tenant_id = v_einladung.tenant_id
     AND dokument.client_id = v_einladung.client_id
     AND dokument.gwg_onboarding_invite_id = v_einladung.id
     FOR UPDATE;
  IF NOT FOUND THEN RETURN 'GONE'; END IF;
  PERFORM 1 FROM public.document_version fassung
    WHERE fassung.document_id = p_document_id FOR UPDATE;
  SELECT * INTO v_fassung FROM public.document_version fassung
   WHERE fassung.document_id = p_document_id ORDER BY fassung.version_no LIMIT 1;
  IF v_fassung.id IS NULL
     OR v_dokument.classification <> 'GWG_EVIDENCE'
     OR v_dokument.deleted_at IS NOT NULL
     OR v_dokument.gwg_destruction_requested_at IS NOT NULL
     OR v_dokument.gwg_destroyed_at IS NOT NULL
     OR (v_fassung.scan_status = 'CLEAN' AND (NOT v_fassung.immutable
           OR COALESCE(btrim(v_fassung.storage_version_id), '') = ''))
     OR (SELECT count(*) FROM public.document_version fassung
          WHERE fassung.document_id = p_document_id) <> 1
     OR EXISTS (SELECT 1 FROM public.gwg_id_document nachweis
                 WHERE nachweis.document_id = p_document_id) THEN
    RETURN 'BLOCKED';
  END IF;

  -- Die Frist gilt für Nachweise der Prüfung. Was der Mandant vor der Einreichung zurückzieht,
  -- gehört nicht dazu; deshalb ohne Frist, und der Worker hebt die Sperre im Speicher auf.
  INSERT INTO public.storage_orphan (
    tenant_id, source, intent, storage_bucket, storage_key, storage_version_id, sha256,
    size_bytes, immutable, updated_at)
  VALUES (
    v_einladung.tenant_id, 'portal.gwg.discard', v_fassung.storage_version_id IS NULL,
    v_fassung.storage_bucket, v_fassung.storage_key, COALESCE(v_fassung.storage_version_id, ''),
    v_fassung.sha256, v_fassung.size_bytes, FALSE, clock_timestamp());
  PERFORM set_config('app.gwg_discard_document_id', p_document_id::text, TRUE);
  DELETE FROM public.document_version fassung WHERE fassung.document_id = p_document_id;
  PERFORM app.clear_guard_markers();
  UPDATE public.gwg_onboarding_invite einladung
     SET uploaded_document_ids = CASE
           WHEN jsonb_typeof(einladung.uploaded_document_ids) = 'array'
             THEN einladung.uploaded_document_ids - p_document_id::text
           ELSE einladung.uploaded_document_ids END,
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE einladung.id = v_einladung.id;
  DELETE FROM public.document dokument WHERE dokument.id = p_document_id;
  PERFORM app.audit_append_guest(
    'gwg.onboarding.upload.discard', 'document', p_document_id::text,
    jsonb_build_object('title', v_dokument.title, 'inviteId', v_einladung.id),
    '{"discarded": true}');
  RETURN 'DISCARDED';
END;
$function$;

-- Datei, deren neueste Fassung geprüft und vollständig gespeichert ist; sonst eine leere Zeile.
CREATE FUNCTION app.gwg_guest_clean_version(
  p_invite public.gwg_onboarding_invite,
  p_document_id uuid
) RETURNS public.document_version
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT fassung
    FROM public.document dokument
    JOIN public.document_version fassung ON fassung.id = (
           SELECT version.id FROM public.document_version version
            WHERE version.document_id = dokument.id
            ORDER BY version.version_no DESC
            LIMIT 1)
   WHERE dokument.id = p_document_id
     AND dokument.tenant_id = p_invite.tenant_id
     AND dokument.client_id = p_invite.client_id
     AND dokument.classification = 'GWG_EVIDENCE'
     AND dokument.deleted_at IS NULL
     AND dokument.gwg_destruction_requested_at IS NULL
     AND dokument.gwg_destroyed_at IS NULL
     AND fassung.scan_status = 'CLEAN'
     AND fassung.scan_completed_at IS NOT NULL
     AND COALESCE(fassung.storage_version_id, '') <> ''
     AND fassung.size_bytes <= 26214400
$function$;

-- Speicherort einer Ausweisdatei, die zum Formular gehört. Zur Ansicht mit Eintrag im Protokoll;
-- ohne p_view nur für die Seitenzählung vor der Einreichung.
CREATE FUNCTION app.gwg_guest_identity_source(p_document_id uuid, p_view boolean) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_fassung public.document_version;
BEGIN
  IF v_einladung.id IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.gwg_guest_document_ids(v_einladung) datei
                     WHERE datei.document_id = p_document_id) THEN
    RETURN NULL;
  END IF;
  v_fassung := app.gwg_guest_clean_version(v_einladung, p_document_id);
  IF v_fassung.id IS NULL THEN RETURN NULL; END IF;
  IF COALESCE(p_view, TRUE) THEN
    PERFORM app.audit_append_guest(
      'gwg.identity.source.view', 'document', p_document_id::text, NULL,
      jsonb_build_object('clientId', v_einladung.client_id, 'inviteId', v_einladung.id,
                         'versionId', v_fassung.id));
  END IF;
  RETURN (
    SELECT jsonb_build_object(
             'documentId', dokument.id,
             'title', dokument.title,
             'mimeType', COALESCE(v_fassung.mime_type, dokument.mime_type),
             'versionId', v_fassung.id,
             'bucket', v_fassung.storage_bucket,
             'key', v_fassung.storage_key,
             'storageVersionId', v_fassung.storage_version_id,
             'sha256', encode(v_fassung.sha256, 'hex'),
             'sizeBytes', v_fassung.size_bytes::text,
             'pdfPageCount', v_fassung.pdf_page_count)
      FROM public.document dokument
     WHERE dokument.id = p_document_id);
END;
$function$;

-- Die Schutztrigger lassen das Löschen jetzt nur den neuen Funktionen durch, sonst unverändert.
CREATE OR REPLACE FUNCTION app.protect_immutable_document_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  authorized_document TEXT;
  discard_document TEXT;
  inbox_reject_document TEXT;
  erlaubt TEXT[];
  abweichungen TEXT[];
BEGIN
  IF (TG_OP = 'UPDATE' AND OLD.immutable = TRUE) THEN
    -- DOC-VERSION-IMMUTABILITY-001: Jede andere Spalte ist fest. Den Dateityp prüft
    -- document_version_mime_type_protect.
    erlaubt := ARRAY['pdf_page_count', 'pdf_page_count_checked_at', 'mime_type'];
    -- Abschluss eines Uploads: geprüft und mit der Version des Objektspeichers.
    IF (OLD.scan_status = 'PENDING'
        AND OLD.scan_completed_at IS NULL
        AND OLD.storage_version_id IS NULL
        AND NEW.scan_status = 'CLEAN'
        AND NEW.scan_completed_at IS NOT NULL
        AND NEW.storage_version_id IS NOT NULL
        AND btrim(NEW.storage_version_id) <> '') THEN
      erlaubt := erlaubt || ARRAY['scan_status', 'scan_completed_at', 'storage_version_id'];
    END IF;
    abweichungen := app.festschreibung_abweichungen(to_jsonb(OLD), to_jsonb(NEW), erlaubt);
    IF abweichungen <> '{}' THEN
      RAISE EXCEPTION 'document_version ist immutable, Inhaltsfelder duerfen nicht geaendert werden'
        USING ERRCODE = 'restrict_violation',
              DETAIL = 'Spalten: ' || array_to_string(abweichungen, ', ');
    END IF;
    RETURN NEW;
  END IF;

  IF (TG_OP = 'DELETE' AND OLD.immutable = TRUE) THEN
    authorized_document := current_setting('app.gwg_destroy_document_id', TRUE);
    IF authorized_document = OLD.document_id::TEXT
       AND CURRENT_USER = (
         SELECT pg_get_userbyid(p.proowner)
           FROM pg_catalog.pg_proc p
          WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_document_versions(uuid)')
       )
       AND EXISTS (
         SELECT 1 FROM public.document document
          WHERE document.id = OLD.document_id
            AND document.classification = 'GWG_EVIDENCE'
            AND document.gwg_destruction_requested_at IS NOT NULL
            AND document.gwg_destroyed_at IS NULL
       ) THEN
      RETURN OLD;
    END IF;

    discard_document := current_setting('app.gwg_discard_document_id', TRUE);
    IF discard_document = OLD.document_id::TEXT
       AND CURRENT_USER = (
         SELECT pg_get_userbyid(p.proowner)
           FROM pg_catalog.pg_proc p
          WHERE p.oid = pg_catalog.to_regprocedure(
            'app.gwg_guest_discard(uuid)'
          )
       )
       AND EXISTS (
         SELECT 1
           FROM public.document document
           JOIN public.gwg_onboarding_invite invite
             ON invite.id = document.gwg_onboarding_invite_id
          WHERE document.id = OLD.document_id
            AND document.classification = 'GWG_EVIDENCE'
            AND document.tenant_id = app.current_tenant_id()
            AND invite.status IN (
              'PENDING'::public.gwg_invite_status,
              'STARTED'::public.gwg_invite_status
            )
            AND invite.expires_at > CURRENT_TIMESTAMP
            AND NOT EXISTS (
              SELECT 1 FROM public.gwg_id_document id_document
               WHERE id_document.document_id = document.id
            )
       ) THEN
      RETURN OLD;
    END IF;

    inbox_reject_document := current_setting(
      'app.portal_inbox_reject_document_id',
      TRUE
    );
    IF inbox_reject_document = OLD.document_id::TEXT
       AND CURRENT_USER = (
         SELECT pg_get_userbyid(p.proowner)
           FROM pg_catalog.pg_proc p
          WHERE p.oid = pg_catalog.to_regprocedure(
            'app.reject_pending_portal_inbox_attachment(uuid,text)'
          )
       )
       AND OLD.scan_status = 'PENDING'
       AND OLD.scan_completed_at IS NULL
       AND OLD.storage_version_id IS NULL
       AND EXISTS (
         SELECT 1
           FROM public.document document
           JOIN public.portal_inbox_attachment attachment
             ON attachment.accepted_document_id = document.id
          WHERE document.id = OLD.document_id
            AND document.tenant_id = app.current_tenant_id()
            AND document.client_id = attachment.client_id
            AND document.shared_with_client_at IS NULL
            AND document.shared_by_staff IS NULL
            AND document.deleted_at IS NULL
            AND attachment.tenant_id = document.tenant_id
            AND attachment.decision = 'PENDING_REVIEW'
            AND attachment.scan_status = 'CLEAN'
            AND attachment.message_id IS NOT NULL
            AND attachment.sha256 = OLD.sha256
            AND attachment.size_bytes = OLD.size_bytes
       ) THEN
      RETURN OLD;
    END IF;

    RAISE EXCEPTION 'document_version ist immutable und darf nicht geloescht werden'
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN COALESCE(NEW, OLD);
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
             'app.gwg_guest_discard(uuid)'
           )
        )
      )
    ), FALSE);
  END IF;

  -- Eigene Anweisungen: Das Portal darf Zuordnungen und Vormerkung nicht lesen, auch nicht als
  -- Teil eines Ausdrucks, der schon vorher entschieden ist.
  IF NOT row_security_active('public.gwg_id_document') THEN
    beleg.zugeordnet := beleg.zugeordnet OR EXISTS (
      SELECT 1
        FROM public."gwg_id_document" gid
        JOIN public."gwg_check" gc ON gc."id" = gid."gwg_check_id"
        JOIN public."tenant" t ON t."id" = gc."tenant_id"
       WHERE gid."document_id" = old_document OR gid."document_id" = new_document
    );
    beleg.vorgemerkt := beleg.vorgemerkt OR EXISTS (
      SELECT 1 FROM public."document" d
       WHERE (d."id" = old_document OR d."id" = new_document)
         AND d."gwg_destruction_requested_at" IS NOT NULL
    );
  END IF;
  IF beleg.zugeordnet AND NOT authorized_delete AND NOT protected_copy THEN
    RAISE EXCEPTION 'Zugeordneter GwG-Beweisinhalt ist unveraenderlich; neues Dokument anlegen und erneut zuordnen.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF beleg.vorgemerkt AND NOT authorized_delete THEN
    RAISE EXCEPTION 'GwG-Dokument befindet sich in Vernichtung; neue Version nicht zulässig.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP FUNCTION app.discard_open_gwg_onboarding_document(uuid, uuid);
DROP FUNCTION app.discard_failed_gwg_onboarding_upload(uuid, uuid);

REVOKE ALL ON FUNCTION
  app.gwg_ensure_folder(public.gwg_onboarding_invite, uuid, text),
  app.gwg_guest_clean_version(public.gwg_onboarding_invite, uuid),
  app.gwg_guest_upload(text, text, text, text, text, text, bytea, bigint, integer),
  app.gwg_guest_discard(uuid),
  app.gwg_guest_identity_source(uuid, boolean)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.gwg_guest_upload(text, text, text, text, text, text, bytea, bigint, integer),
  app.gwg_guest_discard(uuid),
  app.gwg_guest_identity_source(uuid, boolean)
TO taxtronik_app, taxtronik_owner, taxtronik_portal;

COMMIT;
