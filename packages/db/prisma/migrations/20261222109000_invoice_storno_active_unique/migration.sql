-- Fachkatalog: INV-STORNO-REFERENCE-001
--
-- Ein Korrekturbeleg-Entwurf darf abgebrochen werden. Der Index zählte ihn
-- danach weiter: Die Originalrechnung ließ sich nie mehr stornieren. Eindeutig
-- ist nur noch der nicht abgebrochene Korrekturbeleg je Original. CANCELLED ist
-- ein Endstatus (invoice_protect_update); ein abgebrochener Beleg kann einem
-- späteren nicht nachträglich in die Quere kommen.
--
-- Die neue Bedingung ist schwächer als die bisherige. Bestandsdaten, die den
-- alten Index erfüllen, erfüllen auch diesen.
BEGIN;

DROP INDEX "invoice_storno_of_unique";
CREATE UNIQUE INDEX "invoice_storno_of_unique"
  ON "invoice" ("storno_of_id")
  WHERE "storno_of_id" IS NOT NULL AND "status" <> 'CANCELLED';

COMMIT;
