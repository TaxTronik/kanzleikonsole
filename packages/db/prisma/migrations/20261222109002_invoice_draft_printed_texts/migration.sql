-- Fachkatalog: STBVV-CALCULATION-001, INV-STORNO-REFERENCE-001
--
-- "notes" und die Positionstexte werden auf PDF und XML gedruckt. Bestehende
-- Entwürfe tragen dort noch interne Angaben, die neue Entwürfe nicht mehr haben:
--   1. den Prüfvermerk der StBVV-Übernahme samt Kennung der Kalkulation,
--   2. den Rückzahlungsvermerk eines Korrekturbelegs,
--   3. Auslagen mit technischem Code und interner Begründung sowie Beträge und
--      Rechenweg mit Dezimalpunkt.
-- Dazu erhält ein Korrekturbeleg ohne Leistungszeitraum das Rechnungsdatum des
-- Originals; sonst nennt er den Tag des Stornos als Leistungsdatum.
--
-- Geändert werden nur Entwürfe und nur Texte, die genau dem erzeugten Wortlaut
-- entsprechen. Ausgestellte und abgebrochene Belege bleiben unverändert, ebenso
-- der gespeicherte Nachweis in "stbvv_quote". Idempotent: Ein zweiter Lauf findet
-- den alten Wortlaut nicht mehr. Kontrollarchive eines Entwurfs ersetzt die
-- Anwendung vor der Ausstellung ohnehin (apps/web/src/server/invoicing/archive.ts).
BEGIN;

UPDATE "invoice" i
   SET "notes" = NULL, "updated_at" = now()
  FROM "stbvv_quote_export" export
  JOIN "stbvv_quote" quote ON quote."id" = export."quote_id"
 WHERE export."invoice_id" = i."id"
   AND i."status" = 'DRAFT'
   AND i."sent_at" IS NULL
   AND i."notes" = format(
         'Kalkulation %s · %s. Fachlicher Entwurf; vor Versand Leistungszeitraum, Voraussetzungen, Vorschüsse und Angemessenheit prüfen.',
         quote."id", quote."law_version");

UPDATE "invoice"
   SET "notes" = NULL, "updated_at" = now()
 WHERE "storno_of_id" IS NOT NULL
   AND "status" = 'DRAFT'
   AND "sent_at" IS NULL
   AND "notes" = 'Original war bereits BEZAHLT — Rückzahlung/Zahlungsrückabwicklung gesondert veranlassen (kein automatischer Zahlungsfluss).';

UPDATE "invoice" storno
   SET "service_period_start" = original."issue_date",
       "service_period_end" = original."issue_date",
       "updated_at" = now()
  FROM "invoice" original
 WHERE original."id" = storno."storno_of_id"
   AND storno."status" = 'DRAFT'
   AND storno."sent_at" IS NULL
   AND storno."service_period_start" IS NULL
   AND storno."service_period_end" IS NULL;

-- Neuer Wortlaut wie feePositions in apps/web/src/server/stbvv/service.ts.
DO $stbvv_positions$
DECLARE
  draft RECORD;
  line RECORD;
  other RECORD;
  raw_trace TEXT;
  amounts TEXT;
  heading TEXT;
  calculation TEXT;
  label TEXT;
BEGIN
  FOR draft IN
    SELECT i."id" AS invoice_id, quote."inputs", quote."result"
      FROM "invoice" i
      JOIN "stbvv_quote_export" export ON export."invoice_id" = i."id"
      JOIN "stbvv_quote" quote ON quote."id" = export."quote_id"
     WHERE i."status" = 'DRAFT' AND i."sent_at" IS NULL
  LOOP
    FOR line IN
      SELECT item.value AS l, item.ordinality AS position
        FROM jsonb_array_elements(draft."result" -> 'lines') WITH ORDINALITY AS item
    LOOP
      SELECT string_agg(step.value, ' ' ORDER BY step.ordinality) INTO raw_trace
        FROM jsonb_array_elements_text(line.l -> 'trace') WITH ORDINALITY AS step;
      heading := format('%s · %s · %s',
        line.l ->> 'description', line.l ->> 'provision', line.l ->> 'matter');
      amounts := COALESCE('Gegenstandswert: ' || (line.l ->> 'value') || ' EUR; ', '')
        || format('%s/%s; Anzahl %s; Gebühr vor Anrechnung %s EUR; Anrechnung %s EUR.',
             line.l ->> 'rate', line.l ->> 'denominator', line.l ->> 'quantity',
             ((line.l ->> 'beforeCreditCents')::NUMERIC / 100)::NUMERIC(20, 2),
             ((line.l ->> 'creditCents')::NUMERIC / 100)::NUMERIC(20, 2));
      calculation := amounts || E'\n' || replace(raw_trace, '→', 'ergibt');
      FOR other IN
        SELECT item.value ->> 'id' AS id, item.ordinality AS position
          FROM jsonb_array_elements(draft."result" -> 'lines') WITH ORDINALITY AS item
      LOOP
        calculation := replace(calculation,
          format('Beratung %s nach', other.id), format('Beratung (Position %s) nach', other.position));
      END LOOP;
      UPDATE "invoice_position"
         SET "description" = heading || E'\n'
               || regexp_replace(calculation, '(\d)\.(?=\d)', '\1,', 'g')
               || E'\n' || (line.l ->> 'source')
       WHERE "invoice_id" = draft.invoice_id
         AND "position" = line.position
         AND "description" IN (
           heading || E'\n' || amounts || E'\n' || raw_trace || E'\n' || (line.l ->> 'source'),
           heading || E'\n' || amounts || E'\n' || replace(raw_trace, '→', 'ergibt')
             || E'\n' || (line.l ->> 'source'));
    END LOOP;

    FOR line IN
      SELECT item.value AS l,
             item.ordinality + jsonb_array_length(draft."result" -> 'lines') AS position,
             (SELECT input.value ->> 'kind'
                FROM jsonb_array_elements(draft."inputs" -> 'expenses') AS input
               WHERE input.value ->> 'id' = item.value ->> 'id'
               LIMIT 1) AS kind
        FROM jsonb_array_elements(draft."result" -> 'expenses') WITH ORDINALITY AS item
    LOOP
      label := CASE line.kind
        WHEN 'POST_PERCENT' THEN 'Postpauschale (§ 16 StBVV)'
        WHEN 'POST_ACTUAL' THEN 'Tatsächliche Postkosten (§ 16 StBVV)'
        WHEN 'DOCUMENTS' THEN 'Dokumentenpauschale, Papierseiten (§ 17 StBVV, VV 7000 RVG)'
        WHEN 'ELECTRONIC_DOCUMENTS'
          THEN 'Dokumentenpauschale, elektronische Dateien (§ 17 StBVV, VV 7000 RVG)'
        WHEN 'TRAVEL_KM' THEN 'Fahrtkosten (§ 18 StBVV)'
        WHEN 'ABSENCE' THEN 'Abwesenheit (§ 18 StBVV)'
        ELSE 'Tatsächliche Auslagen'
      END;
      UPDATE "invoice_position"
         SET "description" = format('Auslagen · %s · %s', line.l ->> 'matter', label)
       WHERE "invoice_id" = draft.invoice_id
         AND "position" = line.position
         AND "description" =
           format('Auslagen · %s · %s', line.l ->> 'matter', line.l ->> 'description');
    END LOOP;
  END LOOP;
END
$stbvv_positions$;

COMMIT;
