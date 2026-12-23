-- Fachkatalog: FIBU-NACHWEIS-001 (ungeprüfter Entwurf)
--
-- Was fibu zu einem angenommenen Beleg gesagt hat (FP-A7-16, FP-A7-17).
--
-- Mit 200 nimmt fibu den Beleg an, übernimmt einen Kontoauszug aber vielleicht
-- nicht (Datei zu groß, unlesbar, mehrere Konten) oder nur mit einem Hinweis
-- (Buchungen ausgelassen, Konto ohne lesbare IBAN). Bisher verfiel diese Antwort
-- im Worker, und weder Kanzlei noch Mandantin erfuhren davon. Neu an der Bindung
-- (nur BELEG, nur nach der Annahme):
--
--   uebergabe_zweck       Zweck, den fibu am Inhalt erkannt hat; die Bindung
--                         behält daneben den Zweck der Übergabe.
--   uebergabe_abgewiesen  Fester Code, warum fibu den Kontoauszug nicht übernimmt.
--   uebergabe_hinweis     Hinweis von fibu für die Mandantin.
--
-- „Erledigt“ gibt es jetzt auch an einer angenommenen Bindung mit Abweisung oder
-- Hinweis: Die Kanzlei hat ihn gesehen.
--
-- Bestand: Zu früher angenommenen Belegen ist die Antwort nicht gespeichert; die
-- Spalten bleiben leer, bis fibu den Beleg das nächste Mal bestätigt.
BEGIN;

ALTER TABLE public."fibu_document_reference"
  ADD COLUMN "uebergabe_zweck" TEXT,
  ADD COLUMN "uebergabe_abgewiesen" TEXT,
  ADD COLUMN "uebergabe_hinweis" TEXT,
  ADD CONSTRAINT "fibu_document_reference_ergebnis_check" CHECK (
    ("uebergabe_zweck" IS NULL AND "uebergabe_abgewiesen" IS NULL AND "uebergabe_hinweis" IS NULL)
    OR ("fibu_subject" = 'BELEG' AND "fibu_angenommen_am" IS NOT NULL
        AND "uebergabe_zweck" IS NOT NULL
        AND "uebergabe_zweck" IN ('FIBU_BELEG', 'TAXONE_EINGANG', 'KONTOAUSZUG')
        AND ("uebergabe_abgewiesen" IS NULL
             OR ("uebergabe_zweck" = 'KONTOAUSZUG'
                 AND "uebergabe_abgewiesen" ~ '^[A-Z][A-Z0-9_]{1,39}$'))
        AND ("uebergabe_hinweis" IS NULL
             OR char_length("uebergabe_hinweis") BETWEEN 1 AND 500))
  ),
  DROP CONSTRAINT "fibu_document_reference_erledigt_check",
  ADD CONSTRAINT "fibu_document_reference_erledigt_check" CHECK (
    ("erledigt_am" IS NULL AND "erledigt_von" IS NULL)
    OR ("fibu_subject" = 'BELEG' AND "erledigt_am" IS NOT NULL AND "erledigt_von" IS NOT NULL
        AND (("release_reason" IS NOT NULL AND "release_reason" = 'NICHT_ANGENOMMEN')
             OR "uebergabe_abgewiesen" IS NOT NULL
             OR "uebergabe_hinweis" IS NOT NULL))
  );

COMMIT;
