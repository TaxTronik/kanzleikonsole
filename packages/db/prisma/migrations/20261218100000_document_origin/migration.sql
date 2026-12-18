-- Fachkatalog: FIBU-NACHWEIS-001
--
-- Eingangsweg eines Dokuments (E3, Prüfbericht
-- docs/reviews/2026-12-17-fibu-abschluss.md, K-T02; Freigabe E3.5).
--
-- Jedes Dokument trägt, auf welchem Weg es entstanden ist:
--
--   STAFF_UPLOAD   Upload der Kanzlei (Dokumentablage, Anhänge des Wissens)
--   PORTAL_UPLOAD  Upload im Portal (auch Formular-Upload, taxone-Eingang,
--                  angenommene Anlage der Mandantenpost, Anlage im
--                  Tax-CMS-Portal)
--   FIBU_PICKUP    Abholung einer Datei aus fibu
--   OTHER          erzeugte Dokumente (Rechnungen, Exporte …) und ältere
--                  Zeilen ohne Vermerk
--
-- Die ID vergibt in allen Wegen die Konsole; eine Übernahme fremder Bestände
-- gibt es nicht (Entscheidung Rey, 18.12.2026). Der Wert entsteht beim
-- Anlegen und bleibt danach unverändert (Trigger document_origin_immutable,
-- Regelname in DETAIL).
--
-- Bestand: Dokumente einer fibu-Abholung erkennt die Bindung
-- fibu_document_reference (ABHOLUNG); alle übrigen älteren Dokumente bleiben
-- OTHER, weil ihr Eingangsweg nicht vermerkt ist.

CREATE TYPE "DocumentOrigin" AS ENUM ('STAFF_UPLOAD', 'PORTAL_UPLOAD', 'FIBU_PICKUP', 'OTHER');

ALTER TABLE "document" ADD COLUMN "origin" "DocumentOrigin" NOT NULL DEFAULT 'OTHER';

UPDATE "document" d
   SET "origin" = 'FIBU_PICKUP'
  FROM "fibu_document_reference" r
 WHERE r."document_id" = d."id"
   AND r."tenant_id" = d."tenant_id"
   AND r."fibu_subject" = 'ABHOLUNG';

CREATE OR REPLACE FUNCTION app.guard_document_origin()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION 'document: Der Eingangsweg bleibt nach dem Anlegen unverändert.'
    USING ERRCODE = 'restrict_violation', DETAIL = 'document_origin_immutable';
END;
$function$;

REVOKE ALL ON FUNCTION app.guard_document_origin() FROM PUBLIC;

CREATE TRIGGER document_origin_immutable
  BEFORE UPDATE OF origin ON public.document
  FOR EACH ROW
  WHEN (new.origin IS DISTINCT FROM old.origin)
  EXECUTE FUNCTION app.guard_document_origin();
