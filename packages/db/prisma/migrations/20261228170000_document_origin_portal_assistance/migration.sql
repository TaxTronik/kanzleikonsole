-- CLIENT-ASSISTANCE-001 / DOC-PORTAL-SHARING-001.
--
-- Erstellt ein Kontakt im Portal die Ausgabe eines Assistentenvorgangs, entsteht das
-- Dokument vor der Prüfung der Datei und wird erst danach freigegeben. Bis dahin war es
-- in der Datenbank nicht von einem internen Dokument der Kanzlei zu unterscheiden. Der
-- Vermerk entsteht wie die übrigen beim Anlegen und bleibt unverändert.
--
-- Eigene Migration: PostgreSQL lässt den neuen Wert erst nach dem COMMIT zu. Den Bestand
-- vermerkt die folgende.
ALTER TYPE "DocumentOrigin" ADD VALUE 'PORTAL_ASSISTANCE' BEFORE 'OTHER';
