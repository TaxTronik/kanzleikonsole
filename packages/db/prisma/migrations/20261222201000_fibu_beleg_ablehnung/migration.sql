-- Fachkatalog: FIBU-NACHWEIS-001 (ungeprüfter Entwurf)
--
-- Von fibu abgelehnte Belege bleiben sichtbar, bis die Kanzlei sie erledigt
-- (FP-A9-10, docs/reviews/2026-12-21-fibu-anbindung-pruefung.md).
--
-- Lehnt fibu einen nie angenommenen Beleg ab, gibt der Worker die Bindung frei:
-- Das Dokument lässt sich danach löschen oder ersetzen. Bisher verschwand der
-- Beleg damit aus der Liste nicht übergebener Belege, und niemand übergab ihn
-- noch einmal, auch wenn die Ursache behoben war. Neu an der Bindung (nur
-- BELEG):
--
--   erledigt_am, erledigt_von  Die Ablehnung ist erledigt: von einer Person der
--                              Kanzlei oder vom Systemakteur, weil eine neue
--                              Bindung derselben Version sie ablöst. Nur an
--                              einer freigegebenen, nicht angenommenen Bindung.
--   uebergabe_angefordert_am   Eine Person verlangt eine neue Übergabe; der
--                              nächste Lauf des Workers sendet den Beleg ohne
--                              Rücksicht auf Abstand und Zahl der Versuche.
--
-- Bestand: Eine frühere Ablehnung, der eine spätere Bindung derselben Version
-- und desselben Zwecks folgte, gilt als erledigt. Die übrigen erscheinen in der
-- Liste und gehen noch einmal an fibu.
BEGIN;

ALTER TABLE public."fibu_document_reference"
  ADD COLUMN "erledigt_am" TIMESTAMPTZ(6),
  ADD COLUMN "erledigt_von" UUID,
  ADD COLUMN "uebergabe_angefordert_am" TIMESTAMPTZ(6),
  ADD CONSTRAINT "fibu_document_reference_erledigt_check" CHECK (
    ("erledigt_am" IS NULL AND "erledigt_von" IS NULL)
    OR ("fibu_subject" = 'BELEG' AND "erledigt_am" IS NOT NULL AND "erledigt_von" IS NOT NULL
        AND "release_reason" IS NOT NULL AND "release_reason" = 'NICHT_ANGENOMMEN')
  ),
  ADD CONSTRAINT "fibu_document_reference_angefordert_check" CHECK (
    "uebergabe_angefordert_am" IS NULL OR "fibu_subject" = 'BELEG'
  );

UPDATE public."fibu_document_reference" r
   SET "erledigt_am" = r."released_at", "erledigt_von" = r."released_by"
 WHERE r."fibu_subject" = 'BELEG'
   AND r."release_reason" = 'NICHT_ANGENOMMEN'
   AND EXISTS (
     SELECT 1
       FROM public."fibu_document_reference" spaeter
      WHERE spaeter."tenant_id" = r."tenant_id"
        AND spaeter."document_version_id" = r."document_version_id"
        AND spaeter."fibu_beleg_zweck" = r."fibu_beleg_zweck"
        AND spaeter."created_at" > r."created_at"
   );

COMMIT;
