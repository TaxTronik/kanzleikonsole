CREATE OR REPLACE FUNCTION app.payroll_guard_employee_invite()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF TG_OP='UPDATE' AND (
   (OLD.redeemed_at IS NOT NULL AND NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at)
   OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
 ) THEN RAISE EXCEPTION 'Used or revoked payroll link cannot be reopened'; END IF;
 IF app.current_actor_type()='CLIENT_CONTACT' THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Payroll links are revoked, not deleted'; END IF;
  -- Dieselbe Sperre wie beim Speichern des Arbeitnehmerteils: Die Prüfung sieht
  -- einen gleichzeitig gespeicherten Zwischenstand.
  PERFORM 1 FROM public.payroll_intake WHERE id=NEW.intake_id FOR UPDATE;
  IF app.payroll_employee_part_started(NEW.intake_id) THEN RAISE EXCEPTION 'Employee part started: only payroll staff may replace the link'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $function$;
