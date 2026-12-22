-- PORTAL-INBOX-SUBMISSION-001 / DSGVO-OPERATIONAL-RETENTION-001.
--
-- app.portal_inbox_guard: zwei Änderungen.
--
-- 1. Der Zielverlauf eines Antwort-Entwurfs muss nur noch beim Anlegen und beim
--    Absenden (OPEN -> CONSUMED) offen sein. Bisher galt die Prüfung bei jedem
--    UPDATE. Hatte die Kanzlei den Verlauf inzwischen erledigt, ließ sich der
--    Entwurf weder verwerfen noch ablaufen, und der Aufräumjob brach bei jedem
--    Lauf ab.
-- 2. Die Zweige für portal_inbox_thread und portal_inbox_attachment entfallen.
--    Diese Tabellen prüfen seit 20260901006000 app.portal_inbox_thread_guard_v2
--    und app.portal_inbox_attachment_guard_v2; die alten Regeln waren tot und
--    wichen bereits von den geltenden ab. Verhaltensneutral.
--
-- Trigger, Rechte und Eigentümer bleiben.
BEGIN;

CREATE OR REPLACE FUNCTION app.portal_inbox_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  attachment_count INTEGER;
  attachment_size BIGINT;
  message_count INTEGER;
  calculated_manifest BYTEA;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.client client
    WHERE client.id = NEW.client_id AND client.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Portal-Inbox-Mandant gehört nicht zum Tenant-Scope'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF TG_TABLE_NAME = 'portal_inbox_message' THEN
    IF TG_OP <> 'INSERT' THEN
      RAISE EXCEPTION 'Abgesendete Portal-Inbox-Nachrichten sind unveränderlich';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.portal_inbox_thread thread
      WHERE thread.id = NEW.thread_id
        AND thread.tenant_id = NEW.tenant_id
        AND thread.client_id = NEW.client_id
        AND thread.status = 'OPEN'
    ) THEN
      RAISE EXCEPTION 'Nachricht benötigt einen offenen Thread desselben Scope';
    END IF;
    IF NEW.author_type = 'CLIENT_CONTACT' THEN
      IF app.current_actor_type() <> 'CLIENT_CONTACT'
         OR NEW.author_id IS DISTINCT FROM app.current_actor_id()
         OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id) THEN
        RAISE EXCEPTION 'Portal-Nachrichtenautor stimmt nicht mit der aktiven Session überein';
      END IF;
    ELSIF NEW.author_type = 'STAFF' THEN
      IF app.current_actor_type() <> 'STAFF'
         OR NEW.author_id IS DISTINCT FROM app.current_actor_id()
         OR NOT app.portal_inbox_staff_access(NEW.tenant_id, NEW.client_id) THEN
        RAISE EXCEPTION 'Staff-Nachricht benötigt aktuelles Inbox-Recht und Mandantenzugriff';
      END IF;
    END IF;

  ELSIF TG_TABLE_NAME = 'portal_inbox_upload_batch' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.client_contact contact
      WHERE contact.id = NEW.created_by_contact_id
        AND contact.tenant_id = NEW.tenant_id
        AND contact.client_id = NEW.client_id
    ) THEN
      RAISE EXCEPTION 'Upload-Batch-Ersteller gehört nicht zum Mandanten';
    END IF;
    -- Den offenen Zielverlauf brauchen nur Anlegen und Absenden. Verwerfen und
    -- Ablaufen müssen auch gelingen, wenn die Kanzlei ihn inzwischen erledigt hat.
    IF NEW.target_thread_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR (OLD.status = 'OPEN' AND NEW.status = 'CONSUMED'))
       AND NOT EXISTS (
      SELECT 1 FROM public.portal_inbox_thread thread
      WHERE thread.id = NEW.target_thread_id
        AND thread.tenant_id = NEW.tenant_id
        AND thread.client_id = NEW.client_id
        AND thread.status = 'OPEN'
    ) THEN
      RAISE EXCEPTION 'Antwort-Batch benötigt einen offenen Zielthread';
    END IF;
    IF TG_OP = 'INSERT' THEN
      IF app.current_actor_type() <> 'CLIENT_CONTACT'
         OR NEW.created_by_contact_id IS DISTINCT FROM app.current_actor_id()
         OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id)
         OR NEW.status <> 'OPEN'
         OR NEW.expires_at > CURRENT_TIMESTAMP + INTERVAL '24 hours' THEN
        RAISE EXCEPTION 'Nur ein aktiver Portal-Kontakt darf einen eigenen 24h-Batch erzeugen';
      END IF;
    ELSE
      IF ROW(NEW.id, NEW.tenant_id, NEW.client_id, NEW.created_by_contact_id,
             NEW.purpose, NEW.target_thread_id, NEW.expires_at, NEW.created_at)
         IS DISTINCT FROM
         ROW(OLD.id, OLD.tenant_id, OLD.client_id, OLD.created_by_contact_id,
             OLD.purpose, OLD.target_thread_id, OLD.expires_at, OLD.created_at) THEN
        RAISE EXCEPTION 'Upload-Batch-Scope und Frist sind unveränderlich';
      END IF;
      IF OLD.status <> 'OPEN' AND NEW IS DISTINCT FROM OLD THEN
        RAISE EXCEPTION 'Terminaler Upload-Batch ist unveränderlich';
      END IF;
      IF app.current_actor_type() = 'CLIENT_CONTACT' THEN
        IF NEW.created_by_contact_id IS DISTINCT FROM app.current_actor_id()
           OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id)
           OR NEW.status NOT IN ('OPEN', 'CONSUMED', 'DISCARDED') THEN
          RAISE EXCEPTION 'Portal-Kontakt darf nur eigenen offenen Batch finalisieren oder verwerfen';
        END IF;
      ELSIF app.current_actor_type() = 'SYSTEM' THEN
        IF NEW.status NOT IN ('OPEN', 'EXPIRED') THEN
          RAISE EXCEPTION 'Systempfad darf nur offene Batches ablaufen lassen';
        END IF;
      ELSE
        RAISE EXCEPTION 'Upload-Batch-Status ist nicht staffseitig änderbar';
      END IF;

      IF NEW.status = 'CONSUMED' AND OLD.status = 'OPEN' THEN
        SELECT count(*), COALESCE(sum(attachment.size_bytes), 0),
               count(DISTINCT attachment.message_id),
               public.digest(
                 string_agg(
                   attachment.position::TEXT || ':' || encode(attachment.sha256, 'hex') || ':'
                   || attachment.size_bytes::TEXT || ':'
                   || replace(encode(convert_to(attachment.mime_type, 'UTF8'), 'base64'), E'\n', '') || ':'
                   || replace(encode(convert_to(attachment.original_name, 'UTF8'), 'base64'), E'\n', ''),
                   E'\n' ORDER BY attachment.position
                 ),
                 'sha256'
               )
          INTO attachment_count, attachment_size, message_count, calculated_manifest
          FROM public.portal_inbox_attachment attachment
         WHERE attachment.batch_id = NEW.id;
        IF attachment_count < 1 OR attachment_count > 10
           OR attachment_size > 104857600
           OR message_count <> 1
           OR EXISTS (
             SELECT 1 FROM public.portal_inbox_attachment attachment
             WHERE attachment.batch_id = NEW.id
               AND (
                 attachment.message_id IS NULL
                 OR attachment.storage_version_id IS NULL
                 OR attachment.scan_status <> 'CLEAN'
                 OR attachment.decision <> 'PENDING_REVIEW'
               )
           )
           OR NEW.manifest_sha256 IS DISTINCT FROM calculated_manifest THEN
          RAISE EXCEPTION 'Batch-Manifest ist unvollständig, ungeprüft oder nicht hashgebunden';
        END IF;
        IF NEW.purpose = 'REPLY' AND EXISTS (
          SELECT 1 FROM public.portal_inbox_attachment attachment
          JOIN public.portal_inbox_message message ON message.id = attachment.message_id
          WHERE attachment.batch_id = NEW.id
            AND message.thread_id IS DISTINCT FROM NEW.target_thread_id
        ) THEN
          RAISE EXCEPTION 'Antwort-Batch wurde an einen anderen Thread gebunden';
        END IF;
      END IF;
    END IF;

  ELSIF TG_TABLE_NAME = 'portal_inbox_read' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.client_contact contact
      WHERE contact.id = NEW.contact_id
        AND contact.tenant_id = NEW.tenant_id
        AND contact.client_id = NEW.client_id
    ) OR NOT EXISTS (
      SELECT 1 FROM public.portal_inbox_thread thread
      WHERE thread.id = NEW.thread_id
        AND thread.tenant_id = NEW.tenant_id
        AND thread.client_id = NEW.client_id
    ) THEN
      RAISE EXCEPTION 'Lesestand gehört nicht zu Kontakt und Thread desselben Scope';
    END IF;
    IF app.current_actor_type() = 'CLIENT_CONTACT'
       AND (NEW.contact_id IS DISTINCT FROM app.current_actor_id()
            OR NOT app.portal_inbox_contact_access(NEW.tenant_id, NEW.client_id)) THEN
      RAISE EXCEPTION 'Portal-Kontakt darf nur eigenen Lesestand schreiben';
    END IF;
    IF TG_OP = 'UPDATE' AND (
      ROW(NEW.tenant_id, NEW.client_id, NEW.thread_id, NEW.contact_id)
        IS DISTINCT FROM ROW(OLD.tenant_id, OLD.client_id, OLD.thread_id, OLD.contact_id)
      OR NEW.last_read_at < OLD.last_read_at
    ) THEN
      RAISE EXCEPTION 'Lesestand-Scope ist unveränderlich und monoton';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

COMMIT;
