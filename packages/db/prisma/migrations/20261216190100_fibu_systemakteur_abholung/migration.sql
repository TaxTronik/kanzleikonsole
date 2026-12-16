-- Fachkatalog: FIBU-NACHWEIS-001 (ungeprüfter Entwurf), ACCESS-TENANT-RLS-001
--
-- fibu-Anbindung F5 (ADR 0016, Entscheidung 4): Dateien, die in fibu
-- entstehen, holt der Worker fibu-abholung mit dem Systemakteur des Tenants
-- (`knd: SYSTEM`, nur /v1/system/*) aus der Abholtabelle von fibu, legt sie
-- als Dokument an und bestätigt die Referenz.
--
-- fibu_systemakteur: je Tenant eine feste, zufällige UUID (gen_random_uuid,
-- nicht aus der Tenant-ID ableitbar), einmal erzeugt und unveränderlich
-- (Trigger), eindeutig über alle Tenants – wie tcms_systemakteur. fibu führt
-- seine Prüfkette unter dieser ID; eine geänderte ID wäre ein anderer Akteur.
-- Dieselbe Zeile trägt den Lease des Abhollaufs (lauf_halter, lauf_bis): ein
-- Lauf je Tenant gleichzeitig; ein abgestürzter Halter blockiert höchstens
-- bis lauf_bis.
--
-- fibu_abholung: je Abholung von fibu (Tenant + Abhol-ID) genau eine Zeile
-- mit dem Stand des Workers, ohne Inhalte (kein Dateiname, kein Betreff, kein
-- Text):
--   ABGELEGT         Dokument und Bindung (fibu_document_reference) angelegt,
--                    Bestätigung an fibu ausstehend
--   BESTAETIGT       fibu hat die Bestätigung mit der Referenz angenommen
--   ZURUECKGESTELLT  vor dem Abruf der Datei nicht übernommen (Mandant
--                    unbekannt oder nicht aktiv, Ablageklasse fehlt oder ist
--                    unbekannt, Nachricht ohne Zustellweg); jeder Lauf prüft
--                    erneut, nichts wird bestätigt
--   ABGEWIESEN       endgültig nicht übernommen (Virenfund, Datei weicht vom
--                    Eintrag ab, zu groß) bzw. Bestätigung von fibu
--                    abgewiesen (409 VORGANG_ABGESCHLOSSEN) oder Abholung dort
--                    unbekannt (404); kein weiterer Abruf
-- Der Grund ist ein fester Code. ABGELEGT und BESTAETIGT tragen die Bindung,
-- eine abgewiesene Bestätigung behält sie (dann freigegeben). Abhol-ID,
-- Tenant, Art und erster Zeitpunkt sind unveränderlich; BESTAETIGT und
-- ABGEWIESEN sind Endzustände; die Bindung wird höchstens einmal gesetzt.
--
-- Beide Tabellen gehören allein dem Worker (Owner): Die App-Rolle erhält
-- keinerlei Rechte; die Web-App kennt den Systemakteur nicht.
--
-- Erzeugt aus den kanonischen Quellen unter packages/db/prisma/sql
-- (docs/development/kanonische-sql-quellen.md), Tabellen, Indizes, CHECKs und
-- Grants ergänzt:
--   neu:      functions/app.guard_fibu_abholung().sql
--   neu:      functions/app.guard_fibu_systemakteur().sql
--   neu:      policies/fibu_abholung.fibu_abholung_isolation.sql
--   neu:      policies/fibu_systemakteur.fibu_systemakteur_isolation.sql
--   neu:      triggers/fibu_abholung.00_guard_fibu_abholung.sql
--   neu:      triggers/fibu_systemakteur.00_guard_fibu_systemakteur.sql
BEGIN;

CREATE TABLE public."fibu_systemakteur" (
  "tenant_id"   UUID           NOT NULL,
  "akteur_id"   UUID           NOT NULL DEFAULT gen_random_uuid(),
  "erstellt_am" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lauf_halter" UUID,
  "lauf_bis"    TIMESTAMPTZ(6),

  CONSTRAINT "fibu_systemakteur_pkey" PRIMARY KEY ("tenant_id"),
  CONSTRAINT "fibu_systemakteur_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES public."tenant"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "fibu_systemakteur_lauf_check" CHECK (("lauf_halter" IS NULL) = ("lauf_bis" IS NULL))
);
CREATE UNIQUE INDEX "fibu_systemakteur_akteur_id_key" ON public."fibu_systemakteur"("akteur_id");

COMMENT ON TABLE public."fibu_systemakteur" IS
  'Owner-only: Systemakteur der kanzleikonsole für fibu je Tenant (feste ID) und Lease des Abhollaufs.';

CREATE TABLE public."fibu_abholung" (
  "id"                    UUID           NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id"             UUID           NOT NULL,
  "abholung_id"           UUID           NOT NULL,
  "art"                   TEXT           NOT NULL,
  "status"                TEXT           NOT NULL,
  "grund"                 TEXT,
  "document_reference_id" UUID,
  "versuche"              INTEGER        NOT NULL DEFAULT 1,
  "erstmals_am"           TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "geprueft_am"           TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "bestaetigt_am"         TIMESTAMPTZ(6),

  CONSTRAINT "fibu_abholung_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fibu_abholung_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES public."tenant"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "fibu_abholung_document_reference_id_fkey"
    FOREIGN KEY ("document_reference_id") REFERENCES public."fibu_document_reference"("id")
    ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT "fibu_abholung_art_check" CHECK ("art" IN ('DATEI', 'NACHRICHT')),
  CONSTRAINT "fibu_abholung_status_check"
    CHECK ("status" IN ('ABGELEGT', 'BESTAETIGT', 'ZURUECKGESTELLT', 'ABGEWIESEN')),
  CONSTRAINT "fibu_abholung_versuche_check" CHECK ("versuche" >= 1),
  -- Feste Codes ohne Inhalte; ein Grund genau ohne Ablage.
  CONSTRAINT "fibu_abholung_grund_check" CHECK (
    ("status" IN ('ABGELEGT', 'BESTAETIGT')) = ("grund" IS NULL)
    AND ("status" <> 'ZURUECKGESTELLT' OR "grund" IN (
      'MANDANT_UNBEKANNT', 'MANDANT_INAKTIV', 'ABLAGEKLASSE_UNBEKANNT',
      'NACHRICHT_NICHT_UNTERSTUETZT'
    ))
    AND ("status" <> 'ABGEWIESEN' OR "grund" IN (
      'VIRUS', 'DATEI_ABWEICHUNG', 'ZU_GROSS', 'BESTAETIGUNG_ABGELEHNT', 'ABHOLUNG_UNBEKANNT'
    ))
  ),
  -- Ablage nur mit Bindung, Nachrichten nie; bestätigt genau mit Zeitpunkt.
  CONSTRAINT "fibu_abholung_bindung_check" CHECK (
    ("status" NOT IN ('ABGELEGT', 'BESTAETIGT') OR "document_reference_id" IS NOT NULL)
    AND ("status" <> 'ZURUECKGESTELLT' OR "document_reference_id" IS NULL)
    AND ("art" = 'DATEI' OR "document_reference_id" IS NULL)
    AND (("status" = 'BESTAETIGT') = ("bestaetigt_am" IS NOT NULL))
    AND (("grund" IN ('BESTAETIGUNG_ABGELEHNT', 'ABHOLUNG_UNBEKANNT'))
         = ("status" = 'ABGEWIESEN' AND "document_reference_id" IS NOT NULL))
  )
);
CREATE UNIQUE INDEX "fibu_abholung_tenant_abholung_key"
  ON public."fibu_abholung"("tenant_id", "abholung_id");
CREATE UNIQUE INDEX "fibu_abholung_document_reference_id_key"
  ON public."fibu_abholung"("document_reference_id");

COMMENT ON TABLE public."fibu_abholung" IS
  'Owner-only: Stand je Abholung von fibu (ohne Inhalte); schließt ein zweites Dokument je Abholung aus.';

CREATE OR REPLACE FUNCTION app.guard_fibu_systemakteur()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001 (fibu-Anbindung F5): Der Systemakteur eines Tenants
  -- wird einmal erzeugt und nie geändert. fibu führt seine Prüfkette unter
  -- dieser ID; eine geänderte ID wäre ein anderer Akteur. Nur der Lease des
  -- Abhollaufs (lauf_halter, lauf_bis) darf sich ändern.
  IF (NEW.tenant_id, NEW.akteur_id, NEW.erstellt_am)
     IS DISTINCT FROM (OLD.tenant_id, OLD.akteur_id, OLD.erstellt_am) THEN
    RAISE EXCEPTION 'FIBU_SYSTEMAKTEUR_UNVERAENDERLICH: Der Systemakteur eines Tenants ist unveränderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.guard_fibu_abholung()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001 (fibu-Anbindung F5): Stand einer Abholung. Abhol-ID,
  -- Tenant, Art und erster Zeitpunkt sind unveränderlich, die Bindung an ein
  -- Dokument wird höchstens einmal gesetzt. BESTAETIGT und ABGEWIESEN sind
  -- Endzustände; aus ABGELEGT führt nur die Antwort von fibu heraus
  -- (BESTAETIGT, oder ABGEWIESEN mit BESTAETIGUNG_ABGELEHNT bei 409 bzw.
  -- ABHOLUNG_UNBEKANNT bei 404).
  IF (NEW.id, NEW.tenant_id, NEW.abholung_id, NEW.art, NEW.erstmals_am)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.abholung_id, OLD.art, OLD.erstmals_am) THEN
    RAISE EXCEPTION 'FIBU_ABHOLUNG_UNVERAENDERLICH: Abhol-ID, Art und erster Zeitpunkt sind unveränderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.document_reference_id IS NOT NULL
     AND NEW.document_reference_id IS DISTINCT FROM OLD.document_reference_id THEN
    RAISE EXCEPTION 'FIBU_ABHOLUNG_BINDUNG: Die Bindung einer Abholung wird nur einmal gesetzt.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('BESTAETIGT', 'ABGEWIESEN')
     AND (NEW.status, NEW.grund, NEW.bestaetigt_am)
         IS DISTINCT FROM (OLD.status, OLD.grund, OLD.bestaetigt_am) THEN
    RAISE EXCEPTION 'FIBU_ABHOLUNG_ABGESCHLOSSEN: Eine abgeschlossene Abholung bleibt abgeschlossen.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'ABGELEGT'
     AND NEW.status NOT IN ('ABGELEGT', 'BESTAETIGT')
     AND NEW.grund IS DISTINCT FROM 'BESTAETIGUNG_ABGELEHNT'
     AND NEW.grund IS DISTINCT FROM 'ABHOLUNG_UNBEKANNT' THEN
    RAISE EXCEPTION 'FIBU_ABHOLUNG_ABGELEGT: Eine abgelegte Abholung endet nur mit der Antwort von fibu.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER "00_guard_fibu_systemakteur" BEFORE UPDATE ON public.fibu_systemakteur FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_systemakteur();

CREATE TRIGGER "00_guard_fibu_abholung" BEFORE UPDATE ON public.fibu_abholung FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_abholung();

ALTER TABLE public."fibu_systemakteur" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fibu_systemakteur" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."fibu_abholung" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fibu_abholung" FORCE ROW LEVEL SECURITY;

CREATE POLICY fibu_abholung_isolation ON public.fibu_abholung
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = app.current_tenant_id()))
  WITH CHECK ((tenant_id = app.current_tenant_id()));

CREATE POLICY fibu_systemakteur_isolation ON public.fibu_systemakteur
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING ((tenant_id = app.current_tenant_id()))
  WITH CHECK ((tenant_id = app.current_tenant_id()));

-- Die Default-Privilegien des Schemas gewähren neuen Tabellen Rechte an die
-- App-Rolle; hier vollständig zurücknehmen (nur der Worker/Owner).
REVOKE ALL ON TABLE public."fibu_systemakteur" FROM PUBLIC;
REVOKE ALL ON TABLE public."fibu_systemakteur" FROM taxtronik_app;
REVOKE ALL ON TABLE public."fibu_abholung" FROM PUBLIC;
REVOKE ALL ON TABLE public."fibu_abholung" FROM taxtronik_app;

COMMIT;
