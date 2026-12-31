CREATE OR REPLACE FUNCTION app.protect_dsgvo_terminal_evidence()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  abweichungen TEXT[];
BEGIN
  IF TG_OP = 'UPDATE'
     AND (
       NEW."result_document_id" IS DISTINCT FROM OLD."result_document_id"
       OR NEW."result_sha256" IS DISTINCT FROM OLD."result_sha256"
     )
     AND NEW."result_reviewed_at" IS NOT DISTINCT FROM OLD."result_reviewed_at"
     AND NEW."result_reviewed_by" IS NOT DISTINCT FROM OLD."result_reviewed_by" THEN
    NEW."result_reviewed_at" := NULL;
    NEW."result_reviewed_by" := NULL;
  END IF;

  IF NEW."result_document_id" IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public."document" d
       WHERE d."id" = NEW."result_document_id"
         AND d."tenant_id" = NEW."tenant_id"
         AND d."deleted_at" IS NULL
     ) THEN
    RAISE EXCEPTION 'DSGVO-Ergebnisdokument fehlt oder gehört zu einem anderen Tenant.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- DSGVO-REQUEST-EVIDENCE-001: Nach dem Abschluss ist jede Spalte fest.
    IF OLD."status" IN ('COMPLETED', 'REJECTED') THEN
      abweichungen := app.festschreibung_abweichungen(
        to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at']);
      IF abweichungen <> '{}' THEN
        RAISE EXCEPTION 'Abgeschlossener DSGVO-Nachweis ist unveränderlich.'
          USING ERRCODE = 'restrict_violation',
                DETAIL = 'Spalten: ' || array_to_string(abweichungen, ', ');
      END IF;
    -- Dieselbe Matrix wie validateDsgvoStatusEvidence.
    ELSIF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
      (OLD."status" = 'RECEIVED' AND NEW."status" IN ('IN_PROGRESS', 'COMPLETED', 'REJECTED'))
      OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" IN ('COMPLETED', 'REJECTED'))
    ) THEN
      RAISE EXCEPTION 'DSGVO-Antrag: Statuswechsel % → % ist nicht zulässig.', OLD."status", NEW."status"
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
