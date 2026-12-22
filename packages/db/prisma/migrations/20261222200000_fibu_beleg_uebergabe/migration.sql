-- Fachkatalog: FIBU-NACHWEIS-001 (ungeprüfter Entwurf)
--
-- Stand der Übergabe eines Belegs an fibu (FP-A9-10,
-- docs/reviews/2026-12-21-fibu-anbindung-pruefung.md).
--
-- Bisher hing die Wiederholung allein an der Warteschlange: Nach rund zwei
-- Stunden Ausfall blieb eine Bindung ohne Annahme offen, ohne dass jemand den
-- Beleg nachreichte oder sah. Nach einer Wiederherstellung von fibu aus einer
-- älteren Sicherung fehlten dort Belege, die hier als angenommen gelten. Der
-- Worker-Job fibu-belege-nachreichen gleicht beides ab und braucht dafür an
-- der Bindung (nur BELEG):
--
--   von_art, von_id        wer den Beleg eingereicht hat (KANZLEI: Person,
--                          MANDANT: Kontakt); unveränderlich, Teil der
--                          erneuten Übergabe
--   uebergabe_grund        fester Code, warum die letzte Übergabe scheiterte
--   uebergabe_versuche     Versuche in Folge mit diesem Grund (begrenzt die
--                          Wiederholung einer Ablehnung)
--   uebergabe_versucht_am  Zeitpunkt des letzten Versuchs
--   fibu_geprueft_am       fibu hat den angenommenen Beleg nach der Annahme
--                          noch einmal als vorhanden bestätigt; NULL = steht
--                          aus (neu angenommen oder nach einem Verlust)
--
-- Bestand: Bisher reicht nur der taxone-Eingang des Portals Belege ein; dort
-- hat der Kontakt die Version selbst angelegt. von_art und von_id folgen
-- deshalb dem Ersteller der Version, soweit er ein Kontakt dieses Mandanten
-- oder eine Person dieses Tenants ist; sonst bleiben sie leer. Angenommene
-- Belege stehen auf „Bestätigung steht aus“ und werden einmal geprüft.
--
-- Erzeugt mit `pnpm db:sql:migration` aus packages/db/prisma/sql
-- (docs/development/kanonische-sql-quellen.md):
--   geändert: functions/app.guard_fibu_document_reference().sql
BEGIN;

ALTER TABLE public."fibu_document_reference"
  ADD COLUMN "von_art" TEXT,
  ADD COLUMN "von_id" UUID,
  ADD COLUMN "uebergabe_grund" TEXT,
  ADD COLUMN "uebergabe_versuche" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "uebergabe_versucht_am" TIMESTAMPTZ(6),
  ADD COLUMN "fibu_geprueft_am" TIMESTAMPTZ(6),
  ADD CONSTRAINT "fibu_document_reference_urheber_check" CHECK (
    ("von_art" IS NULL AND "von_id" IS NULL)
    OR ("fibu_subject" = 'BELEG' AND "von_id" IS NOT NULL
        AND "von_art" IS NOT NULL AND "von_art" IN ('KANZLEI', 'MANDANT'))
  ),
  ADD CONSTRAINT "fibu_document_reference_uebergabe_check" CHECK (
    ("uebergabe_grund" IS NULL AND "uebergabe_versuche" = 0)
    OR ("fibu_subject" = 'BELEG' AND "uebergabe_grund" IS NOT NULL
        AND "uebergabe_grund" ~ '^[A-Z][A-Z0-9_]{1,39}$'
        AND "uebergabe_versuche" > 0 AND "uebergabe_versucht_am" IS NOT NULL)
  ),
  ADD CONSTRAINT "fibu_document_reference_geprueft_check" CHECK (
    "fibu_geprueft_am" IS NULL
    OR ("fibu_subject" = 'BELEG' AND "fibu_angenommen_am" IS NOT NULL)
  );

UPDATE public."fibu_document_reference" r
   SET "von_art" = 'MANDANT', "von_id" = k."id"
  FROM public."document_version" v
  JOIN public."client_contact" k ON k."id" = v."created_by_id"
 WHERE r."fibu_subject" = 'BELEG'
   AND v."id" = r."document_version_id"
   AND k."tenant_id" = r."tenant_id"
   AND k."client_id" = r."client_id";

UPDATE public."fibu_document_reference" r
   SET "von_art" = 'KANZLEI', "von_id" = s."id"
  FROM public."document_version" v
  JOIN public."staff_user" s ON s."id" = v."created_by_id"
 WHERE r."fibu_subject" = 'BELEG'
   AND r."von_art" IS NULL
   AND v."id" = r."document_version_id"
   AND s."tenant_id" = r."tenant_id"
   AND s."account_kind" = 'STAFF';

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

  IF (NEW.id, NEW.tenant_id, NEW.client_id, NEW.document_id, NEW.document_version_id,
      NEW.sha256, NEW.fibu_subject, NEW.fibu_beleg_zweck, NEW.fibu_abholung_id,
      NEW.fibu_ablageklasse, NEW.fibu_quelle, NEW.fibu_bezug_art, NEW.fibu_bezug_id,
      NEW.von_art, NEW.von_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.client_id, OLD.document_id, OLD.document_version_id,
      OLD.sha256, OLD.fibu_subject, OLD.fibu_beleg_zweck, OLD.fibu_abholung_id,
      OLD.fibu_ablageklasse, OLD.fibu_quelle, OLD.fibu_bezug_art, OLD.fibu_bezug_id,
      OLD.von_art, OLD.von_id, OLD.created_by, OLD.created_at) THEN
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

COMMIT;
