-- Fachkatalog: FIBU-NACHWEIS-001 (ungeprüfter Entwurf), ACCESS-TENANT-RLS-001
--
-- fibu-Anbindung F5 (ADR 0016, Entscheidung 4): Die Bytes bleiben in der
-- kanzleikonsole. fibu hält nur Referenzen (Dokument, Version, SHA-256) auf
-- Dokumente der Konsole: Belege, die die Konsole nach dem Scan zur Auswertung
-- schickt (Bezug BELEG), und Dateien, die in fibu entstehen und die der
-- Worker fibu-abholung als Dokument ablegt und mit der Referenz bestätigt
-- (Bezug ABHOLUNG). Damit ein Dokument, auf das fibu verweist, nicht still
-- gelöscht oder verändert wird, hält fibu_document_reference die Bindung wie
-- tcms_document_reference (TCMS-NACHWEIS-001): Mandant, Dokument, genau die
-- verwiesene Version mit ihrem SHA-256 und der Gegenstand in fibu. Offen ist
-- eine Bindung, solange released_at NULL ist.
--
-- Integrität:
--   - Der Guard lässt beim Anlegen nur die neueste, sauber gescannte Version
--     eines nicht gelöschten Dokuments desselben Tenants und Mandanten mit
--     genau diesem SHA-256 zu, ohne GwG-, Personal- oder Lohnbezug und ohne
--     Onboarding- oder Formularbezug; er sperrt die Dokumentzeile geteilt
--     (serialisiert mit Soft-Delete, Umklassifizierung und neuer Version).
--   - Bezug und Inhalt sind danach unveränderlich; „von fibu angenommen“
--     (fibu_angenommen_am) wird höchstens einmal und nie nach einer Freigabe
--     gesetzt; eine Freigabe braucht Person und festen Grund und ist
--     endgültig.
--   - Je Tenant höchstens eine Bindung je Abholung (alle Zustände: Schlüssel
--     der Idempotenz des Workers) und höchstens eine offene je Version und
--     Zweck eines Belegs.
--   - Rückfallebene für jeden Pfad (auch Owner): Soft-Delete, Wechsel in einen
--     ausgeschlossenen Rahmen, Mandanten- oder Tenantwechsel und neue
--     Versionen eines Dokuments mit offener Bindung weist die Datenbank ab
--     (restrict_violation, Marker „in fibu verknüpft“; database-error.ts
--     ordnet ihn als FIBU_DOCUMENT_LOCKED ein). Fremdschlüssel auf Dokument
--     und Version ohne Kaskade verhindern hartes Löschen; eine Bindung wird
--     nie gelöscht, nur freigegeben (außer in der Kaskade des Tenants).
--   - Mandantenpaar über app.enforce_tenant_client_pair_integrity.
-- RLS wie die Nachbartabellen (ENABLE + FORCE, Isolation je Tenant); die
-- App-Rolle legt an und ändert, löscht aber nichts.
--
-- Erzeugt aus den kanonischen Quellen unter packages/db/prisma/sql
-- (docs/development/kanonische-sql-quellen.md), Tabelle, Indizes, CHECKs und
-- Grants ergänzt:
--   neu:      functions/app.guard_fibu_document_reference().sql
--   neu:      functions/app.guard_fibu_document_reference_delete().sql
--   neu:      functions/app.guard_fibu_referenced_document().sql
--   neu:      functions/app.guard_fibu_referenced_document_scope().sql
--   neu:      functions/app.guard_fibu_referenced_document_version().sql
--   neu:      policies/fibu_document_reference.fibu_document_reference_isolation.sql
--   neu:      triggers/document.document_fibu_reference_delete_guard.sql
--   neu:      triggers/document.document_fibu_reference_scope_guard.sql
--   neu:      triggers/document_version.document_version_fibu_reference_guard.sql
--   neu:      triggers/fibu_document_reference.00_tenant_client_pair_integrity.sql
--   neu:      triggers/fibu_document_reference.fibu_document_reference_guard.sql
--   neu:      triggers/fibu_document_reference.fibu_document_reference_no_delete.sql
BEGIN;

CREATE TABLE public."fibu_document_reference" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "client_id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "document_version_id" UUID NOT NULL,
  "sha256" BYTEA NOT NULL,
  "fibu_subject" TEXT NOT NULL,
  "fibu_beleg_zweck" TEXT,
  "fibu_abholung_id" UUID,
  "fibu_ablageklasse" TEXT,
  "fibu_quelle" TEXT,
  "fibu_bezug_art" TEXT,
  "fibu_bezug_id" UUID,
  "fibu_angenommen_am" TIMESTAMPTZ(6),
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "released_at" TIMESTAMPTZ(6),
  "released_by" UUID,
  "release_reason" TEXT,

  CONSTRAINT "fibu_document_reference_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fibu_document_reference_sha256_check" CHECK (octet_length("sha256") = 32),
  -- Genau ein Bezug: BELEG (Beleg zur Auswertung, Zweck aus BELEG_ZWECKE des
  -- Vertrags) oder ABHOLUNG (Datei aus der Abholtabelle von fibu mit Abhol-ID,
  -- Ablageklasse, Quelle und Bezug in fibu).
  CONSTRAINT "fibu_document_reference_subject_check" CHECK (
    ("fibu_subject" = 'BELEG'
      AND "fibu_beleg_zweck" IS NOT NULL
      AND "fibu_beleg_zweck" IN ('FIBU_BELEG', 'TAXONE_EINGANG', 'KONTOAUSZUG')
      AND "fibu_abholung_id" IS NULL AND "fibu_ablageklasse" IS NULL
      AND "fibu_quelle" IS NULL AND "fibu_bezug_art" IS NULL AND "fibu_bezug_id" IS NULL)
    OR ("fibu_subject" = 'ABHOLUNG'
      AND "fibu_beleg_zweck" IS NULL
      AND "fibu_abholung_id" IS NOT NULL AND "fibu_ablageklasse" IS NOT NULL
      AND "fibu_quelle" IS NOT NULL AND "fibu_bezug_art" IS NOT NULL
      AND "fibu_bezug_id" IS NOT NULL)
  ),
  -- Ablageklasse, Quelle und Bezugsart als feste Codes; welche es gibt, legt
  -- der Vertrag von fibu fest (Ablageklasse ab F3b, Quellen und Bezugsarten
  -- ändern sich mit F3b/F4). Die Werte prüft der Vertrag im Client, die
  -- Zuordnung der Ablageklasse der Worker gegen seine feste Tabelle.
  CONSTRAINT "fibu_document_reference_code_check" CHECK (
    ("fibu_ablageklasse" IS NULL OR "fibu_ablageklasse" ~ '^[A-Z][A-Z0-9_]{1,39}$')
    AND ("fibu_quelle" IS NULL OR "fibu_quelle" ~ '^[A-Z][A-Z0-9_]{1,39}$')
    AND ("fibu_bezug_art" IS NULL OR "fibu_bezug_art" ~ '^[A-Z][A-Z0-9_]{1,39}$')
  ),
  -- Freigabe nur mit Person und festem Grund (dreiwertige Logik: der Grund
  -- ist ausdrücklich NOT NULL, vgl. 20261020200000 beim Tax-CMS):
  -- NICHT_ANGENOMMEN (fibu hat Beleg bzw. Bestätigung abgewiesen), ENTFERNT
  -- (fibu führt den Gegenstand nicht mehr).
  CONSTRAINT "fibu_document_reference_release_check" CHECK (
    ("released_at" IS NULL AND "released_by" IS NULL AND "release_reason" IS NULL)
    OR ("released_at" IS NOT NULL AND "released_by" IS NOT NULL
        AND "release_reason" IS NOT NULL
        AND "release_reason" IN ('NICHT_ANGENOMMEN', 'ENTFERNT'))
  )
);

ALTER TABLE public."fibu_document_reference" ADD CONSTRAINT "fibu_document_reference_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES public."tenant"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public."fibu_document_reference" ADD CONSTRAINT "fibu_document_reference_client_id_fkey"
  FOREIGN KEY ("client_id") REFERENCES public."client"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public."fibu_document_reference" ADD CONSTRAINT "fibu_document_reference_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES public."document"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public."fibu_document_reference" ADD CONSTRAINT "fibu_document_reference_document_version_id_fkey"
  FOREIGN KEY ("document_version_id") REFERENCES public."document_version"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Sperren: offene Bindungen eines Dokuments (trägt den Tenant-FK).
CREATE INDEX "fibu_document_reference_tenant_id_document_id_idx"
  ON public."fibu_document_reference"("tenant_id", "document_id");
-- Bindungen eines Mandanten (Anzeige); trägt den Mandanten-FK.
CREATE INDEX "fibu_document_reference_client_id_idx"
  ON public."fibu_document_reference"("client_id");
CREATE INDEX "fibu_document_reference_document_id_idx"
  ON public."fibu_document_reference"("document_id");
CREATE INDEX "fibu_document_reference_document_version_id_idx"
  ON public."fibu_document_reference"("document_version_id");
-- Idempotenz der Abholung: höchstens eine Bindung je Abholung und Tenant, auch
-- nach einer Freigabe (der Worker legt nie ein zweites Dokument an).
CREATE UNIQUE INDEX "fibu_document_reference_abholung_key"
  ON public."fibu_document_reference"("tenant_id", "fibu_abholung_id")
  WHERE "fibu_abholung_id" IS NOT NULL;
-- Ein Beleg: höchstens eine offene Bindung je Version und Zweck (fibu nimmt
-- dieselbe Version mit demselben Hash idempotent an).
CREATE UNIQUE INDEX "fibu_document_reference_open_beleg_key"
  ON public."fibu_document_reference"("tenant_id", "document_version_id", "fibu_beleg_zweck")
  WHERE "fibu_subject" = 'BELEG' AND "released_at" IS NULL;

ALTER TABLE public."fibu_document_reference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fibu_document_reference" FORCE ROW LEVEL SECURITY;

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
  -- und Inhalt unveränderlich; „von fibu angenommen“ wird höchstens einmal
  -- und nie nach der Freigabe gesetzt, die Freigabe ist endgültig.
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
      NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.client_id, OLD.document_id, OLD.document_version_id,
      OLD.sha256, OLD.fibu_subject, OLD.fibu_beleg_zweck, OLD.fibu_abholung_id,
      OLD.fibu_ablageklasse, OLD.fibu_quelle, OLD.fibu_bezug_art, OLD.fibu_bezug_id,
      OLD.created_by, OLD.created_at) THEN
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

CREATE OR REPLACE FUNCTION app.guard_fibu_document_reference_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001: Eine Bindung an fibu ist der Anker der Lösch-,
  -- Versions- und Umklassifizierungssperre und der Idempotenz der Abholung
  -- (eine Bindung je Abholung, auch freigegeben). Sie wird deshalb nie
  -- gelöscht, nur freigegeben. Die App-Rolle hat ohnehin kein DELETE; dieser
  -- Trigger hält die Regel für jede Rolle. Ausnahme ist die Kaskade beim
  -- Löschen des Tenants (der Tenant ist dann nicht mehr sichtbar).
  IF NOT EXISTS (SELECT 1 FROM public.tenant t WHERE t.id = OLD.tenant_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'fibu_document_reference: eine Bindung wird nie gelöscht, nur freigegeben'
    USING ERRCODE = 'restrict_violation';
END
$function$;

CREATE OR REPLACE FUNCTION app.guard_fibu_referenced_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001: Ein Dokument, auf das eine offene Bindung an fibu
  -- zeigt (fibu führt Dokument, Version und SHA-256 als Referenz), wird auf
  -- keinem Pfad still gelöscht (Soft-Delete). Rückfallebene für jeden Pfad.
  IF EXISTS (
    SELECT 1
      FROM public.fibu_document_reference r
     WHERE r.document_id = OLD.id
       AND r.tenant_id = OLD.tenant_id
       AND r.released_at IS NULL
  ) THEN
    RAISE EXCEPTION 'document: in fibu verknüpft, Löschen gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION app.guard_fibu_referenced_document_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001: Ein Dokument mit offener Bindung an fibu bleibt in dem
  -- Rahmen, in dem es gebunden werden durfte (app.guard_fibu_document_reference):
  -- keine GwG-, Personal- oder private Mitarbeiterunterlage, kein Lohnbezug,
  -- kein Onboarding- oder Formularbezug, und bei seinem Mandanten und Tenant.
  -- Sonst liefe die Referenz in fibu etwa in die GwG-Pflichtvernichtung oder
  -- zeigte still auf ein Dokument eines anderen Mandanten. Gesperrt für jede
  -- Rolle (WHEN des Triggers: nur Wechsel in einen solchen Rahmen).
  IF EXISTS (
    SELECT 1
      FROM public.fibu_document_reference r
     WHERE r.document_id = OLD.id
       AND r.tenant_id = OLD.tenant_id
       AND r.released_at IS NULL
  ) THEN
    IF NEW.client_id IS DISTINCT FROM OLD.client_id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
      RAISE EXCEPTION 'document: in fibu verknüpft, Mandantenwechsel gesperrt'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RAISE EXCEPTION 'document: in fibu verknüpft, Umklassifizieren gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION app.guard_fibu_referenced_document_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001: Eine Bindung an fibu meint genau die verwiesene
  -- Fassung. Solange sie offen ist, bekommt das Dokument auf keinem Pfad eine
  -- neue Version. Die Dokumentzeile wird zuerst gesperrt (FOR NO KEY UPDATE):
  -- Das Anlegen einer Bindung sperrt sie FOR SHARE und prüft die neueste
  -- Version – wer zuerst sperrt, gewinnt. Die Prüfung ist ein eigenes
  -- Statement nach der Sperre und sieht eine inzwischen committete Bindung.
  PERFORM 1
     FROM public.document d
    WHERE d.id = NEW.document_id
      FOR NO KEY UPDATE OF d;
  IF EXISTS (
    SELECT 1
      FROM public.fibu_document_reference r
     WHERE r.document_id = NEW.document_id
       AND r.released_at IS NULL
  ) THEN
    RAISE EXCEPTION 'document_version: in fibu verknüpft, neue Version gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER document_fibu_reference_delete_guard BEFORE UPDATE OF deleted_at ON public.document FOR EACH ROW WHEN (((old.deleted_at IS NULL) AND (new.deleted_at IS NOT NULL))) EXECUTE FUNCTION app.guard_fibu_referenced_document();

CREATE TRIGGER document_fibu_reference_scope_guard BEFORE UPDATE OF classification, requires_payroll_access, gwg_onboarding_invite_id, form_submission_id, client_id, tenant_id ON public.document FOR EACH ROW WHEN (((new.client_id IS DISTINCT FROM old.client_id) OR (new.tenant_id IS DISTINCT FROM old.tenant_id) OR ((new.classification IS DISTINCT FROM old.classification) AND (new.classification = ANY (ARRAY['GWG_EVIDENCE'::public.document_classification, 'PERSONNEL'::public.document_classification, 'STAFF_PRIVATE'::public.document_classification]))) OR (new.requires_payroll_access AND (NOT old.requires_payroll_access)) OR ((new.gwg_onboarding_invite_id IS NOT NULL) AND (new.gwg_onboarding_invite_id IS DISTINCT FROM old.gwg_onboarding_invite_id)) OR ((new.form_submission_id IS NOT NULL) AND (new.form_submission_id IS DISTINCT FROM old.form_submission_id)))) EXECUTE FUNCTION app.guard_fibu_referenced_document_scope();

CREATE TRIGGER document_version_fibu_reference_guard BEFORE INSERT ON public.document_version FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_referenced_document_version();

CREATE TRIGGER "00_tenant_client_pair_integrity" BEFORE INSERT OR UPDATE OF tenant_id, client_id ON public.fibu_document_reference FOR EACH ROW EXECUTE FUNCTION app.enforce_tenant_client_pair_integrity();

CREATE TRIGGER fibu_document_reference_guard BEFORE INSERT OR UPDATE ON public.fibu_document_reference FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_document_reference();

CREATE TRIGGER fibu_document_reference_no_delete BEFORE DELETE ON public.fibu_document_reference FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_document_reference_delete();

CREATE POLICY fibu_document_reference_isolation ON public.fibu_document_reference
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = app.current_tenant_id()))
  WITH CHECK ((tenant_id = app.current_tenant_id()));

-- Die Default-Privilegien geben der App-Rolle auch DELETE; Bindungen bleiben
-- als Nachweis erhalten und werden nur freigegeben.
REVOKE ALL ON public."fibu_document_reference" FROM PUBLIC, taxtronik_app;
GRANT SELECT, INSERT, UPDATE ON public."fibu_document_reference" TO taxtronik_app;

COMMIT;
