CREATE OR REPLACE FUNCTION app.guard_fibu_document_reference()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  neueste RECORD;
  verfuegbar BOOLEAN;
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
      RAISE EXCEPTION 'fibu_document_reference: Dokument dieses Mandanten nicht verfügbar'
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
