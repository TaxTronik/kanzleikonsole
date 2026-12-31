-- INV-LIFECYCLE-FREEZE-001, SP-02.
--
-- An einer versendeten Rechnung ließen sich Kennung, Versandzeitpunkt und die Verweise
-- auf das archivierte PDF und die XRechnung noch ändern. Offen bleiben Status nach
-- Matrix, Zahltag und updated_at; die beiden Verweise trägt das Archiv einmal nach.

-- Die Prüfung steht vor BEGIN: Scheitert sie in einer offenen Transaktion, zeigt `prisma
-- migrate deploy` nur „current transaction is aborted“ statt dieser Meldung.
--
-- Ein Verweis auf ein Dokument ohne Version ließe sich danach nicht mehr ersetzen, und
-- die Rechnung wäre nicht abrufbar. Die Anwendung legt Dokument, Version und Verweis in
-- einer Transaktion an; eine solche Zeile stammt aus einem Eingriff und ist vorher zu
-- klären. Beim Format PDF ist der Upload der Beleg, dort ändert sich nichts.
DO $$
DECLARE
  beleg bigint;
  xrechnung bigint;
BEGIN
  SELECT count(*) FILTER (WHERE spalte = 'document_id'),
         count(*) FILTER (WHERE spalte = 'xrechnung_document_id')
    INTO beleg, xrechnung
    FROM public.invoice i
   CROSS JOIN LATERAL (VALUES ('document_id', i.document_id),
                              ('xrechnung_document_id', i.xrechnung_document_id)) AS v(spalte, id)
   WHERE i.status <> 'DRAFT' AND i.format <> 'PDF' AND v.id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.document_version f WHERE f.document_id = v.id);
  IF beleg + xrechnung > 0 THEN
    RAISE EXCEPTION 'Versendete Rechnungen verweisen auf ein Dokument ohne Version: invoice.document_id=%, invoice.xrechnung_document_id=%.', beleg, xrechnung
      USING HINT = 'Die Dateiversion aus einer Sicherung wiederherstellen. Gibt es sie nicht mehr, den genannten Verweis leeren (UPDATE public.invoice SET <document_id oder xrechnung_document_id> = NULL WHERE id = ...); der nächste Abruf erzeugt dann einen neuen Beleg, der nicht der versendete ist. Die Suche nennt docs/operations/day-2-operations.md, Abschnitt „Abgebrochene Migration“.';
  END IF;
END
$$;

BEGIN;

CREATE OR REPLACE FUNCTION app.invoice_protect_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    abweichungen TEXT[];
BEGIN
    -- INV-LIFECYCLE-FREEZE-001: Nach dem Versand ist jede Spalte fest, die hier nicht
    -- steht. Die Belegverweise trägt das Archiv einmal nach.
    IF OLD.status <> 'DRAFT' THEN
        abweichungen := app.festschreibung_abweichungen(
            to_jsonb(OLD), to_jsonb(NEW),
            ARRAY['status', 'paid_at', 'updated_at'],
            ARRAY['document_id', 'xrechnung_document_id']);
        IF abweichungen <> '{}' THEN
            RAISE EXCEPTION 'Festschreibung: Rechnung % ist nach dem Versand unveränderlich.', OLD.number
                USING ERRCODE = 'restrict_violation',
                      DETAIL = 'Spalten: ' || array_to_string(abweichungen, ', ');
        END IF;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NOT (
            (OLD.status = 'DRAFT'   AND NEW.status IN ('SENT', 'CANCELLED')) OR
            (OLD.status = 'SENT'    AND NEW.status IN ('PAID', 'OVERDUE', 'CANCELLED')) OR
            (OLD.status = 'OVERDUE' AND NEW.status IN ('PAID', 'CANCELLED')) OR
            (OLD.status = 'PAID'    AND NEW.status = 'CANCELLED')
        ) THEN
            RAISE EXCEPTION 'Festschreibung: Statuswechsel % → % ist nicht zulässig.', OLD.status, NEW.status
                USING ERRCODE = 'restrict_violation';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

COMMIT;
