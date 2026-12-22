-- DOC-UPLOAD-JOURNAL-001 / DOC-VERSION-IMMUTABILITY-001 / GWG-SELF-ONBOARDING-001.
--
-- Scheitert der Upload eines Ausweises über eine GwG-Einladung und liegt
-- nachweislich keine Datei im Speicher, blieb bisher ein Dokument ohne Datei
-- stehen: Der Unveränderlichkeitsschutz lehnte auch das Löschen der leeren,
-- nie finalisierten Version ab.
--
-- app.discard_failed_gwg_onboarding_upload entfernt genau diesen Satz. Sie gilt
-- nur im Systemkontext der Kanzlei, nur für einen Beleg dieser Einladung ohne
-- Zuordnung zu einer Prüfung und nur, wenn seine einzige Version PENDING und
-- ohne Speicherversion ist. Der Status der Einladung zählt nicht: Der Upload
-- kann gerade daran gescheitert sein, dass sie inzwischen geschlossen ist.
-- Der Unveränderlichkeitstrigger erkennt nur diesen Weg an, ein gesetztes GUC
-- allein öffnet das Löschen nicht. Ob die Datei fehlt, prüft die Anwendung
-- vorher im Speicher.
BEGIN;

CREATE FUNCTION app.discard_failed_gwg_onboarding_upload(p_invite_id uuid, p_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  v_version_count INTEGER;
  v_pending_count INTEGER;
BEGIN
  IF app.current_tenant_id() IS NULL OR app.current_actor_type() IS DISTINCT FROM 'SYSTEM' THEN
    RAISE EXCEPTION 'Gescheiterte GwG-Uploads dürfen nur im gebundenen Systemkontext entfernt werden.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Dieselbe Reihenfolge wie Upload und Verwerfen: Einladung, Dokument, Version.
  PERFORM d."id"
    FROM public."gwg_onboarding_invite" inv
    JOIN public."document" d
      ON d."gwg_onboarding_invite_id" = inv."id"
     AND d."tenant_id" = inv."tenant_id"
     AND d."client_id" = inv."client_id"
   WHERE inv."id" = p_invite_id
     AND inv."tenant_id" = app.current_tenant_id()
     AND d."id" = p_document_id
     AND d."classification" = 'GWG_EVIDENCE'
     AND d."deleted_at" IS NULL
     AND d."gwg_destruction_requested_at" IS NULL
     AND d."gwg_destroyed_at" IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM public."gwg_id_document" gid
        WHERE gid."document_id" = d."id"
     )
   FOR UPDATE OF inv, d;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gescheiterter GwG-Upload ist nicht entfernbar.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  PERFORM dv."id"
    FROM public."document_version" dv
   WHERE dv."document_id" = p_document_id
   FOR UPDATE;
  SELECT count(*)::INTEGER,
         count(*) FILTER (
           WHERE dv."scan_status" = 'PENDING'
             AND dv."scan_completed_at" IS NULL
             AND dv."storage_version_id" IS NULL
         )::INTEGER
    INTO v_version_count, v_pending_count
    FROM public."document_version" dv
   WHERE dv."document_id" = p_document_id;
  IF v_version_count <> 1 OR v_pending_count <> 1 THEN
    RAISE EXCEPTION 'GwG-Upload ist bereits abgeschlossen und bleibt erhalten.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  PERFORM set_config('app.gwg_failed_upload_document_id', p_document_id::TEXT, TRUE);
  DELETE FROM public."document_version" WHERE "document_id" = p_document_id;
  DELETE FROM public."document" WHERE "id" = p_document_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gescheiterter GwG-Upload konnte nicht entfernt werden.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  PERFORM set_config('app.gwg_failed_upload_document_id', '', TRUE);
END;
$function$;

REVOKE ALL ON FUNCTION app.discard_failed_gwg_onboarding_upload(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.discard_failed_gwg_onboarding_upload(uuid, uuid)
  TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.protect_immutable_document_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  authorized_document TEXT;
  discard_document TEXT;
  inbox_reject_document TEXT;
  failed_upload_document TEXT;
BEGIN
  IF (TG_OP = 'UPDATE' AND OLD.immutable = TRUE) THEN
    IF (OLD.scan_status = 'PENDING'
        AND OLD.scan_completed_at IS NULL
        AND OLD.storage_version_id IS NULL
        AND NEW.scan_status = 'CLEAN'
        AND NEW.scan_completed_at IS NOT NULL
        AND NEW.storage_version_id IS NOT NULL
        AND btrim(NEW.storage_version_id) <> ''
        AND OLD.id IS NOT DISTINCT FROM NEW.id
        AND OLD.storage_bucket IS NOT DISTINCT FROM NEW.storage_bucket
        AND OLD.storage_key IS NOT DISTINCT FROM NEW.storage_key
        AND OLD.sha256 IS NOT DISTINCT FROM NEW.sha256
        AND OLD.size_bytes IS NOT DISTINCT FROM NEW.size_bytes
        AND OLD.immutable IS NOT DISTINCT FROM NEW.immutable
        AND OLD.version_no IS NOT DISTINCT FROM NEW.version_no
        AND OLD.document_id IS NOT DISTINCT FROM NEW.document_id
        AND OLD.created_at IS NOT DISTINCT FROM NEW.created_at
        AND OLD.created_by_id IS NOT DISTINCT FROM NEW.created_by_id) THEN
      RETURN NEW;
    END IF;

    IF (OLD.id IS DISTINCT FROM NEW.id
        OR OLD.storage_bucket IS DISTINCT FROM NEW.storage_bucket
        OR OLD.storage_key IS DISTINCT FROM NEW.storage_key
        OR OLD.storage_version_id IS DISTINCT FROM NEW.storage_version_id
        OR OLD.sha256 IS DISTINCT FROM NEW.sha256
        OR OLD.size_bytes IS DISTINCT FROM NEW.size_bytes
        OR OLD.immutable IS DISTINCT FROM NEW.immutable
        OR OLD.scan_status IS DISTINCT FROM NEW.scan_status
        OR OLD.scan_completed_at IS DISTINCT FROM NEW.scan_completed_at
        OR OLD.version_no IS DISTINCT FROM NEW.version_no
        OR OLD.document_id IS DISTINCT FROM NEW.document_id
        OR OLD.created_at IS DISTINCT FROM NEW.created_at
        OR OLD.created_by_id IS DISTINCT FROM NEW.created_by_id) THEN
      RAISE EXCEPTION 'document_version ist immutable, Inhaltsfelder duerfen nicht geaendert werden'
        USING ERRCODE = 'restrict_violation';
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
            'app.discard_open_gwg_onboarding_document(uuid,uuid)'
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

    failed_upload_document := current_setting('app.gwg_failed_upload_document_id', TRUE);
    IF failed_upload_document = OLD.document_id::TEXT
       AND CURRENT_USER = (
         SELECT pg_get_userbyid(p.proowner)
           FROM pg_catalog.pg_proc p
          WHERE p.oid = pg_catalog.to_regprocedure(
            'app.discard_failed_gwg_onboarding_upload(uuid,uuid)'
          )
       )
       AND OLD.scan_status = 'PENDING'
       AND OLD.scan_completed_at IS NULL
       AND OLD.storage_version_id IS NULL
       AND EXISTS (
         SELECT 1
           FROM public.document document
          WHERE document.id = OLD.document_id
            AND document.tenant_id = app.current_tenant_id()
            AND document.classification = 'GWG_EVIDENCE'
            AND document.gwg_onboarding_invite_id IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM public.gwg_id_document id_document
               WHERE id_document.document_id = document.id
            )
       ) THEN
      RETURN OLD;
    END IF;

    RAISE EXCEPTION 'document_version ist immutable und darf nicht geloescht werden'
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

COMMIT;
