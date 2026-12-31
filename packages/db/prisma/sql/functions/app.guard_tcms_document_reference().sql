CREATE OR REPLACE FUNCTION app.guard_tcms_document_reference()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  neueste RECORD;
  verfuegbar BOOLEAN;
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
  -- Der Idempotenzschlüssel der Meldung (tcms_report_key,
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
    -- Ein Kontakt darf die Zeile nicht ändern und deshalb nicht selbst sperren.
    IF app.current_actor_type() = 'CLIENT_CONTACT' THEN
      PERFORM app.portal_lock_document(NEW.document_id);
    ELSE
      PERFORM 1 FROM public.document d WHERE d.id = NEW.document_id FOR SHARE OF d;
    END IF;
    EXECUTE format($q$
      SELECT EXISTS (
        SELECT 1 FROM %I.document d
         WHERE d.id = $1
           AND d.tenant_id = $2
           AND d.client_id = $3
           AND d.deleted_at IS NULL
           AND d.gwg_destroyed_at IS NULL
           AND d.gwg_onboarding_invite_id IS NULL
           AND d.form_submission_id IS NULL
           AND d.requires_payroll_access = FALSE
           AND d.classification NOT IN ('GWG_EVIDENCE', 'PERSONNEL', 'STAFF_PRIVATE'))
      $q$, app.read_schema())
      INTO verfuegbar USING NEW.document_id, NEW.tenant_id, NEW.client_id;
    IF NOT verfuegbar THEN
      RAISE EXCEPTION 'tcms_document_reference: Dokument dieses Mandanten nicht verfügbar'
        USING ERRCODE = 'check_violation';
    END IF;
    EXECUTE format($q$
      SELECT v.id, v.sha256, v.scan_status, v.scan_completed_at
        FROM %I.document_version v
       WHERE v.document_id = $1
       ORDER BY v.version_no DESC
       LIMIT 1
      $q$, app.read_schema())
      INTO neueste USING NEW.document_id;
    IF neueste.id IS DISTINCT FROM NEW.document_version_id
       OR neueste.sha256 IS DISTINCT FROM NEW.sha256
       -- Der eigene Upload eines Kontakts ist hier noch ungeprüft. Übergeben und ausgeliefert
       -- wird eine Fassung erst nach der Prüfung.
       OR NOT ((neueste.scan_status = 'CLEAN' AND neueste.scan_completed_at IS NOT NULL)
         OR (neueste.scan_status = 'PENDING'
             AND app.current_actor_type() IS NOT DISTINCT FROM 'CLIENT_CONTACT')) THEN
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
