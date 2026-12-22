-- PAYROLL-INTAKE-001
-- Offene Kanzleianlagen sind für Arbeitgeberkontakt und arbeitnehmende Person nicht
-- sichtbar. Sie halten deshalb nur den Abschluss der Kanzleiprüfung (REVIEWED) auf,
-- nicht mehr die Abgabe (SUBMITTED); eigene offene Uploads der Beteiligten weiterhin.
-- Damit die Prüfung danach möglich bleibt, darf die Kanzlei einen begonnenen Upload
-- im eingereichten Vorgang abschließen (auch nach dem Zugriffsende) oder verwerfen.
-- Verwerfen kann die Kanzlei auch den begonnenen Upload eines Beteiligten: Ohne die
-- Originaldatei lässt er sich nicht abschließen und hielte dessen Abgabe dauerhaft auf.
-- Neue Anlagen, Prüfexporte und abgeschlossene Nachweise sind davon nicht berührt.
BEGIN;

CREATE OR REPLACE FUNCTION app.payroll_guard_pending_sources()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
 IF NEW.status IN ('SUBMITTED','REVIEWED') AND EXISTS (
   SELECT 1 FROM public.payroll_attachment a WHERE a.intake_id=NEW.id AND a.status='PENDING'
   AND (a.audience<>'STAFF' OR NEW.status='REVIEWED')
   AND NOT EXISTS(SELECT 1 FROM public.payroll_export e WHERE e.attachment_id=a.id)
 ) THEN RAISE EXCEPTION 'Finish pending payroll source uploads before submission'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.payroll_guard_submission()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE i public.payroll_intake;
BEGIN
 IF TG_TABLE_NAME='payroll_intake' THEN
  IF OLD.employer_confirmed_at IS NOT NULL AND
    ROW(NEW.employer_answers,NEW.employer_confirmed_at) IS DISTINCT FROM ROW(OLD.employer_answers,OLD.employer_confirmed_at) AND
    NOT (app.current_actor_type()='STAFF' AND NEW.status='RETURNED' AND NEW.employer_confirmed_at IS NULL AND NEW.employer_answers=OLD.employer_answers)
    THEN RAISE EXCEPTION 'Confirmed employer part requires staff return'; END IF;
 ELSE
  SELECT * INTO i FROM public.payroll_intake WHERE id=NEW.intake_id FOR UPDATE;
  IF i.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'Payroll intake revoked'; END IF;
  IF NEW.audience='STAFF' AND i.status='REVIEWED' THEN
   IF NEW.revision<>i.revision THEN RAISE EXCEPTION 'Reviewed payroll revision changed'; END IF;
   IF TG_OP='UPDATE' AND NOT EXISTS(SELECT 1 FROM public.payroll_export e WHERE e.attachment_id=NEW.id AND e.intake_id=i.id AND e.revision=i.revision AND e.kind IN ('PDF','ZIP') AND e.status='PENDING') THEN RAISE EXCEPTION 'Reviewed upload requires a bound export'; END IF;
  ELSIF TG_OP='UPDATE' AND NEW.audience='STAFF' AND i.status='SUBMITTED'
    AND NOT EXISTS(SELECT 1 FROM public.payroll_export e WHERE e.attachment_id=NEW.id) THEN
   NULL; -- begonnene Kanzleianlage: abschließen, bevor die Prüfung abgeschlossen wird
  ELSE
   IF i.status NOT IN ('DRAFT','RETURNED') OR i.expires_at<=CURRENT_TIMESTAMP
     OR (NEW.audience='EMPLOYER' AND i.employer_confirmed_at IS NOT NULL)
     OR (NEW.audience='EMPLOYEE' AND i.employee_submitted_at IS NOT NULL)
     THEN RAISE EXCEPTION 'Payroll part not open for upload'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $function$;

CREATE FUNCTION app.payroll_guard_attachment_discard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
 IF app.current_actor_type() IN ('STAFF','CLIENT_CONTACT') AND (
   OLD.status<>'PENDING'
   OR EXISTS(SELECT 1 FROM public.payroll_export e WHERE e.attachment_id=OLD.id)
 ) THEN RAISE EXCEPTION 'Only open payroll uploads can be discarded'; END IF;
 RETURN OLD;
END $$;

REVOKE ALL ON FUNCTION app.payroll_guard_attachment_discard() FROM PUBLIC;

CREATE TRIGGER payroll_attachment_discard_guard
BEFORE DELETE ON public.payroll_attachment
FOR EACH ROW EXECUTE FUNCTION app.payroll_guard_attachment_discard();

COMMIT;
