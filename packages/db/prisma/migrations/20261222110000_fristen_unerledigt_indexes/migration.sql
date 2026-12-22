-- Fachkatalog: TAX-CONTROL-STATUS-001
--
-- Das Fristenkontrollbuch führt jede Frist ohne nachgewiesenen Abschluss, ohne
-- untere Datumsgrenze. Bisher las jede Zählung dafür auch die gesamte erledigte
-- Historie. Diese Teilindizes enthalten nur Zeilen, denen Abschlusszeit oder
-- handelnde Person fehlt.
--
-- Die Bedingungen kommen ohne Vergleich mit dem Status aus: Prisma übergibt
-- Enumwerte als CAST($1::text AS …). Das ist zur Planungszeit keine Konstante,
-- ein Teilindex mit `status <> 'DONE'` käme deshalb nie zum Zug. Zeilen mit
-- vollständigem Abschlussnachweis, aber offenem Status prüft das Kontrollbuch
-- vorab in reinem SQL; dafür stehen die beiden *_abschluss_ohne_status_idx, die
-- im Regelfall leer sind.
--
-- Rückbau: DROP INDEX der fünf Indizes; die Ergebnisse bleiben gleich, nur die
-- Laufzeit steigt.

BEGIN;

CREATE INDEX "tax_deadline_unerledigt_idx"
  ON public."tax_deadline" ("tenant_id", "due_date")
  WHERE "completed_at" IS NULL OR "completed_by_staff" IS NULL;

CREATE INDEX "tax_deadline_abschluss_ohne_status_idx"
  ON public."tax_deadline" ("tenant_id", "due_date")
  WHERE "status" <> 'DONE' AND "completed_at" IS NOT NULL AND "completed_by_staff" IS NOT NULL;

CREATE INDEX "request_unerledigt_idx"
  ON public."request" ("tenant_id", "due_at")
  WHERE "closed_at" IS NULL OR "closed_by_staff" IS NULL;

CREATE INDEX "request_abschluss_ohne_status_idx"
  ON public."request" ("tenant_id", "due_at")
  WHERE "status" <> 'CLOSED' AND "closed_at" IS NOT NULL AND "closed_by_staff" IS NOT NULL;

CREATE INDEX "client_reminder_unerledigt_idx"
  ON public."client_reminder" ("tenant_id", "due_date")
  WHERE "done_at" IS NULL OR "done_by_staff" IS NULL;

COMMIT;
