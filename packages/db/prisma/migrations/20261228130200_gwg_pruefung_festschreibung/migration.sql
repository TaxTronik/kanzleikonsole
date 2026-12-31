-- GWG-RISK-REVIEW-001, GWG-RETENTION-DESTRUCTION-001, SP-08.
--
-- Nach der Freigabe hielt die Datenbank nur Rechtsträger und Vertreter fest. Risiko,
-- Freigabevermerk, Gültigkeit, Notizen und Status blieben änderbar. Jetzt bleibt nur
-- der Wechsel auf EXPIRED. Die Vernichtung hob den Vergleich bisher ganz auf; sie darf
-- jetzt nur noch genau die Angaben leeren, die sie leeren soll.

-- Die Prüfung steht vor BEGIN: Scheitert sie in einer offenen Transaktion, zeigt `prisma
-- migrate deploy` nur „current transaction is aborted“ statt dieser Meldung.
--
-- Offene Prüfungen mit Freigabevermerk wären danach weder zu bearbeiten noch zu
-- beenden: 00_gwg_check_identity_verification_guard lehnt ihren Wechsel auf EXPIRED ab.
-- Die Anwendung setzt eine freigegebene Prüfung nie auf offen zurück. Abgelehnte
-- Prüfungen mit Vermerk bearbeitet niemand mehr, sie stören keinen Ablauf.
DO $$
DECLARE anzahl BIGINT;
BEGIN
  SELECT count(*) INTO anzahl
    FROM public.gwg_check
   WHERE status IN ('DRAFT', 'IN_REVIEW') AND verified_at IS NOT NULL AND destroyed_at IS NULL;
  IF anzahl > 0 THEN
    RAISE EXCEPTION 'Offene GwG-Prüfungen tragen einen Freigabevermerk: gwg_check.verified_at=%.', anzahl
      USING HINT = 'Nach fachlicher Klärung den Vermerk entfernen (UPDATE public.gwg_check SET verified_at = NULL, verified_by = NULL WHERE id = ...) und die Prüfung in der Anwendung freigeben.';
  END IF;
END
$$;

BEGIN;

CREATE OR REPLACE FUNCTION app.protect_verified_gwg_legal_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  authorized_check_destruction BOOLEAN := FALSE;
  authorized_grandfather_exit BOOLEAN := FALSE;
  erlaubt TEXT[];
  abweichungen TEXT[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."destroyed_at" IS NOT NULL THEN
      RAISE EXCEPTION 'Neue GwG-Pruefung darf keinen Vernichtungsvermerk tragen.'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  authorized_check_destruction := COALESCE((
    current_setting('app.gwg_destroy_check_id', TRUE) = OLD."id"::TEXT
    AND CURRENT_USER = (
      SELECT pg_get_userbyid(p.proowner)
        FROM pg_catalog.pg_proc p
       WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_check(uuid)')
    )
  ), FALSE);

  -- Trigger 00_gwg_check_identity_verification_guard setzt beim ersten
  -- Verlassen eines grandfathered VERIFIED-Checks das Cutover-Flag auf true.
  -- Genau diese irreversible Richtung ist Teil des gueltigen Statuswechsels.
  authorized_grandfather_exit :=
    OLD."status" = 'VERIFIED'
    AND NEW."status" <> 'VERIFIED'
    AND OLD."identity_assignment_required" = FALSE
    AND NEW."identity_assignment_required" = TRUE;

  -- Ein vernichteter Check ist bis auf updated_at vollstaendig unveraenderlich.
  IF OLD."destroyed_at" IS NOT NULL
     AND app.festschreibung_abweichungen(to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at']) <> '{}'
  THEN
    RAISE EXCEPTION 'Vernichteter GwG-Check ist bis auf updated_at unveraenderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW."destroyed_at" IS DISTINCT FROM OLD."destroyed_at"
     AND NOT authorized_check_destruction
  THEN
    RAISE EXCEPTION 'GwG-Vernichtungsvermerk darf nur kontrolliert gesetzt werden.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- GWG-RETENTION-DESTRUCTION-001: Die Vernichtung leert genau diese Angaben. Status,
  -- Freigabe, Risikostufe und Einreichung bleiben als Nachweis stehen.
  IF authorized_check_destruction
     AND OLD."destroyed_at" IS NULL
     AND NEW."destroyed_at" IS NOT NULL
  THEN
    IF app.festschreibung_abweichungen(
         to_jsonb(OLD), to_jsonb(NEW),
         ARRAY['risk_answers', 'risk_breakdown', 'notes', 'rejected_reason', 'legal_form',
               'register_number', 'register_authority', 'ownership_structure_notes',
               'no_register_entry', 'representative_names', 'destroyed_at', 'updated_at']
       ) <> '{}'
       OR num_nonnulls(
            NEW."risk_answers", NEW."risk_breakdown", NEW."notes", NEW."rejected_reason",
            NEW."legal_form", NEW."register_number", NEW."register_authority",
            NEW."ownership_structure_notes"
          ) > 0
       OR NEW."no_register_entry" IS DISTINCT FROM FALSE
       OR NEW."representative_names" IS DISTINCT FROM '{}'::TEXT[]
    THEN
      RAISE EXCEPTION 'GwG-Vernichtung weicht vom festgelegten Zielmuster ab.'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- GWG-RISK-REVIEW-001: Nach der Freigabe bleibt nur das Ablaufen. Jede andere Spalte
  -- ist fest, auch eine, die erst spaeter hinzukommt.
  IF OLD."verified_at" IS NOT NULL OR OLD."status" = 'VERIFIED' THEN
    erlaubt := ARRAY['updated_at'];
    IF NEW."status" = 'EXPIRED' THEN
      erlaubt := erlaubt || ARRAY['status'];
    END IF;
    IF authorized_grandfather_exit THEN
      erlaubt := erlaubt || ARRAY['identity_assignment_required'];
    END IF;
    abweichungen := app.festschreibung_abweichungen(to_jsonb(OLD), to_jsonb(NEW), erlaubt);
    IF abweichungen <> '{}' THEN
      RAISE EXCEPTION 'Einmal verifizierter GwG-Rechtstraeger-Snapshot ist unveraenderlich.'
        USING ERRCODE = 'restrict_violation',
              DETAIL = 'Spalten: ' || array_to_string(abweichungen, ', ');
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

COMMIT;
