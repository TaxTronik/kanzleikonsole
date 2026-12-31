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
