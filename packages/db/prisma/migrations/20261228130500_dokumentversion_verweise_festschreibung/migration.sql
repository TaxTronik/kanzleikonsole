-- DOC-VERSION-IMMUTABILITY-001, FIBU-NACHWEIS-001, TCMS-NACHWEIS-001.
--
-- Unveränderliche Dokumentversion, Bindungen an fibu und tcms und der Meldevorgang des
-- Portals nennen jetzt ebenfalls, was änderbar ist. Zulässige Abläufe und Meldungen
-- bleiben gleich; neu ist, dass eine später ergänzte Spalte von selbst fest ist.
BEGIN;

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

CREATE OR REPLACE FUNCTION app.guard_fibu_document_reference()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  neueste RECORD;
BEGIN
  -- FIBU-NACHWEIS-001 (fibu-Anbindung F5, ADR 0016 Entscheidung 4): Bindung
  -- eines Dokuments der kanzleikonsole an einen Gegenstand in fibu (Beleg zur
  -- Auswertung oder abgeholte Datei). Angelegt wird sie nur für die neueste,
  -- sauber finalisierte Version eines nicht gelöschten Dokuments genau dieses
  -- Mandanten mit genau diesem SHA-256 und ohne GwG-, Personal-, Lohn-,
  -- Onboarding- oder Formularbezug (wie TCMS-NACHWEIS-001). Danach sind Bezug
  -- und Inhalt unveränderlich, bei einem Beleg auch der Urheber; „von fibu
  -- angenommen“ wird höchstens einmal und nie nach der Freigabe gesetzt, die
  -- Freigabe ist endgültig. Frei änderbar ist nur der Stand der Übergabe
  -- (uebergabe_*, fibu_geprueft_am; FP-A9-10).
  IF TG_OP = 'INSERT' THEN
    IF NEW.released_at IS NOT NULL OR NEW.released_by IS NOT NULL
       OR NEW.release_reason IS NOT NULL OR NEW.fibu_angenommen_am IS NOT NULL THEN
      RAISE EXCEPTION 'fibu_document_reference: eine neue Bindung ist weder angenommen noch freigegeben'
        USING ERRCODE = 'check_violation';
    END IF;
    -- Die Dokumentzeile wird geteilt gesperrt: Ein paralleles Soft-Delete,
    -- eine Umklassifizierung oder eine neue Version (FOR UPDATE bzw. FOR NO
    -- KEY UPDATE) wartet bzw. lässt diesen Insert scheitern.
    PERFORM 1
       FROM public.document d
      WHERE d.id = NEW.document_id
        AND d.tenant_id = NEW.tenant_id
        AND d.client_id = NEW.client_id
        AND d.deleted_at IS NULL
        AND d.gwg_destroyed_at IS NULL
        AND d.gwg_onboarding_invite_id IS NULL
        AND d.form_submission_id IS NULL
        AND d.requires_payroll_access = FALSE
        AND d.classification NOT IN ('GWG_EVIDENCE', 'PERSONNEL', 'STAFF_PRIVATE')
        FOR SHARE OF d;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fibu_document_reference: Dokument dieses Mandanten nicht verfügbar'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT v.id, v.sha256, v.scan_status, v.scan_completed_at
      INTO neueste
      FROM public.document_version v
     WHERE v.document_id = NEW.document_id
     ORDER BY v.version_no DESC
     LIMIT 1;
    IF NOT FOUND
       OR neueste.id IS DISTINCT FROM NEW.document_version_id
       OR neueste.sha256 IS DISTINCT FROM NEW.sha256
       OR neueste.scan_status IS DISTINCT FROM 'CLEAN'
       OR neueste.scan_completed_at IS NULL THEN
      RAISE EXCEPTION 'fibu_document_reference: nur die neueste, saubere Version mit diesem SHA-256'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- Annahme und Freigabe haben unten eigene Regeln.
  IF app.festschreibung_abweichungen(
       to_jsonb(OLD), to_jsonb(NEW),
       ARRAY['fibu_angenommen_am', 'released_at', 'released_by', 'release_reason',
             'fibu_geprueft_am', 'uebergabe_grund', 'uebergabe_versuche',
             'uebergabe_versucht_am', 'uebergabe_angefordert_am', 'uebergabe_zweck',
             'uebergabe_abgewiesen', 'uebergabe_hinweis', 'erledigt_am', 'erledigt_von']
     ) <> '{}' THEN
    RAISE EXCEPTION 'fibu_document_reference: Bezug und Inhalt sind unveränderlich'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.fibu_angenommen_am IS DISTINCT FROM OLD.fibu_angenommen_am
     AND (OLD.fibu_angenommen_am IS NOT NULL OR OLD.released_at IS NOT NULL
          OR NEW.released_at IS NOT NULL) THEN
    RAISE EXCEPTION 'fibu_document_reference: die Annahme durch fibu wird nur einmal und nur offen gesetzt'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.released_at IS NOT NULL
     AND (NEW.released_at, NEW.released_by, NEW.release_reason)
         IS DISTINCT FROM (OLD.released_at, OLD.released_by, OLD.release_reason) THEN
    RAISE EXCEPTION 'fibu_document_reference: eine Freigabe ist endgültig'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION app.guard_tcms_document_reference()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  neueste RECORD;
BEGIN
  -- TCMS-NACHWEIS-001 (TCMS Stufe 3): Verweis eines Tax-CMS-Nachweises auf ein
  -- Dokument der kanzleikonsole. Angelegt wird er nur für die neueste, sauber
  -- finalisierte Version eines nicht gelöschten Dokuments genau dieses
  -- Mandanten mit genau diesem SHA-256 und ohne GwG-, Personal- oder
  -- Lohnbezug. Danach sind Bezug und Inhalt unveränderlich; die Nachweis-ID
  -- des Tax-CMS wird höchstens einmal gesetzt, die Freigabe ist endgültig.
  -- TCMS s7 (Integration): Anlagen einer Ereignismeldung aus dem Portal
  -- (tcms_subject = 'EVENT') binden das Dokument ebenso. Die Ereignis-ID
  -- vergibt das Tax-CMS erst mit der Meldung; sie wird höchstens einmal
  -- gesetzt, der Bezug (Durchführung oder Ereignis) nie geändert.
  -- kk-tcms-s10nach: Der Idempotenzschlüssel der Meldung (tcms_report_key,
  -- nur EVENT) verbindet die Anlagen mit ihrem Meldevorgang
  -- (tcms_portal_report); er steht ab der Anlage fest.
  IF TG_OP = 'INSERT' THEN
    IF NEW.released_at IS NOT NULL OR NEW.released_by IS NOT NULL
       OR NEW.release_reason IS NOT NULL THEN
      RAISE EXCEPTION 'tcms_document_reference: ein neuer Verweis ist nicht freigegeben'
        USING ERRCODE = 'check_violation';
    END IF;
    -- Die Dokumentzeile wird geteilt gesperrt: Ein paralleles Soft-Delete
    -- (FOR UPDATE der Löschaktion) wartet bzw. lässt diesen Insert scheitern.
    PERFORM 1
       FROM public.document d
      WHERE d.id = NEW.document_id
        AND d.tenant_id = NEW.tenant_id
        AND d.client_id = NEW.client_id
        AND d.deleted_at IS NULL
        AND d.gwg_destroyed_at IS NULL
        AND d.gwg_onboarding_invite_id IS NULL
        AND d.form_submission_id IS NULL
        AND d.requires_payroll_access = FALSE
        AND d.classification NOT IN ('GWG_EVIDENCE', 'PERSONNEL', 'STAFF_PRIVATE')
        FOR SHARE OF d;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'tcms_document_reference: Dokument dieses Mandanten nicht verfügbar'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT v.id, v.sha256, v.scan_status, v.scan_completed_at
      INTO neueste
      FROM public.document_version v
     WHERE v.document_id = NEW.document_id
     ORDER BY v.version_no DESC
     LIMIT 1;
    IF NOT FOUND
       OR neueste.id IS DISTINCT FROM NEW.document_version_id
       OR neueste.sha256 IS DISTINCT FROM NEW.sha256
       OR neueste.scan_status IS DISTINCT FROM 'CLEAN'
       OR neueste.scan_completed_at IS NULL THEN
      RAISE EXCEPTION 'tcms_document_reference: nur die neueste, saubere Version mit diesem SHA-256'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- Nachweis-ID, Ereignis-ID und Freigabe haben unten eigene Regeln.
  IF app.festschreibung_abweichungen(
       to_jsonb(OLD), to_jsonb(NEW),
       ARRAY['tcms_evidence_id', 'tcms_event_id', 'released_at', 'released_by', 'release_reason']
     ) <> '{}' THEN
    RAISE EXCEPTION 'tcms_document_reference: Bezug und Inhalt sind unveränderlich'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tcms_evidence_id IS DISTINCT FROM OLD.tcms_evidence_id
     AND (OLD.tcms_evidence_id IS NOT NULL OR OLD.released_at IS NOT NULL) THEN
    RAISE EXCEPTION 'tcms_document_reference: die Nachweis-ID wird nur einmal gesetzt'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tcms_event_id IS DISTINCT FROM OLD.tcms_event_id
     AND (OLD.tcms_event_id IS NOT NULL OR OLD.released_at IS NOT NULL) THEN
    RAISE EXCEPTION 'tcms_document_reference: die Ereignis-ID wird nur einmal gesetzt'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.released_at IS NOT NULL
     AND (NEW.released_at, NEW.released_by, NEW.release_reason)
         IS DISTINCT FROM (OLD.released_at, OLD.released_by, OLD.release_reason) THEN
    RAISE EXCEPTION 'tcms_document_reference: eine Freigabe ist endgültig'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION app.guard_tcms_portal_report()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- TCMS-NACHWEIS-001 (kk-tcms-s10nach): Meldevorgang einer Ereignismeldung
  -- aus dem Portal mit Idempotenzschlüssel (TCMS s10). Eine Zeile entsteht vor
  -- dem Ablegen der Anlagen (noch nicht gesendet); unmittelbar vor dem ersten
  -- Senden kommen Sendezeitpunkt und der verschlüsselte Inhalt dazu (CHECK:
  -- beides oder keines, nur im Format der Secret-Box). Kontakt, Mandant,
  -- Schlüssel und Anlage sind unveränderlich, der Sendezeitpunkt wird genau
  -- einmal gesetzt. Gelöscht wird die Zeile nach der Klärung (angenommen,
  -- eindeutig abgelehnt) bzw. nach Ablauf des Wiederholungsfensters.
  IF TG_OP = 'INSERT' THEN
    IF NEW.sent_at IS NOT NULL OR NEW.payload_enc IS NOT NULL
       OR NEW.attempts <> 0 OR NEW.last_attempt_at IS NOT NULL THEN
      RAISE EXCEPTION 'tcms_portal_report: ein neuer Meldevorgang ist noch nicht gesendet'
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM 1
       FROM public.client_contact c
      WHERE c.id = NEW.contact_id
        AND c.tenant_id = NEW.tenant_id
        AND c.client_id = NEW.client_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'tcms_portal_report: Kontakt gehört nicht zu diesem Mandanten'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- Sendezeitpunkt und Inhalt haben unten eigene Regeln.
  IF app.festschreibung_abweichungen(
       to_jsonb(OLD), to_jsonb(NEW),
       ARRAY['sent_at', 'payload_enc', 'lease_until', 'lease_token', 'attempts', 'last_attempt_at']
     ) <> '{}' THEN
    RAISE EXCEPTION 'tcms_portal_report: Bezug und Schlüssel sind unveränderlich'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.sent_at IS NOT NULL AND NEW.sent_at IS DISTINCT FROM OLD.sent_at THEN
    RAISE EXCEPTION 'tcms_portal_report: der Sendezeitpunkt wird nur einmal gesetzt'
      USING ERRCODE = 'check_violation';
  END IF;
  -- kk-tcms-fix4 (Härtung): Der gespeicherte Inhalt ändert sich nur mit dem
  -- ersten Senden (sent_at wird im selben Statement gesetzt) oder durch den
  -- Re-Wrap der Secret-Box (`pnpm secret-box:rewrap`, secret-box-rewrap.ts):
  -- nur payload_enc neu verschlüsselt, die Zeile gesendet, alles andere
  -- unverändert, über DATABASE_URL (Superuser `taxtronik` laut
  -- secret-rotation.md bzw. Owner-Verbindung). Der Re-Wrap liest alle Tenants
  -- dieser Tabelle mit FORCE RLS und braucht dafür BYPASSRLS; die App-Rolle
  -- (RLS) ändert einen gespeicherten Inhalt deshalb nie.
  IF NEW.payload_enc IS DISTINCT FROM OLD.payload_enc
     AND NOT (OLD.sent_at IS NULL AND NEW.sent_at IS NOT NULL)
     AND NOT (
       OLD.sent_at IS NOT NULL
       AND OLD.payload_enc IS NOT NULL
       AND NEW.payload_enc IS NOT NULL
       AND app.festschreibung_abweichungen(
             to_jsonb(OLD), to_jsonb(NEW), ARRAY['payload_enc']) = '{}'
       AND EXISTS (
         SELECT 1
           FROM pg_catalog.pg_roles r
          WHERE r.rolname = current_user
            AND (r.rolsuper OR r.rolbypassrls)
       )
     ) THEN
    RAISE EXCEPTION 'tcms_portal_report: der Inhalt ändert sich nur mit dem ersten Senden oder durch den Re-Wrap'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

COMMIT;
