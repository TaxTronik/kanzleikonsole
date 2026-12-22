-- PAYROLL-INTAKE-001
-- Angaben und Anlagen der arbeitnehmenden Person bleiben dem Arbeitgeberkontakt
-- verborgen. Ein Einmallink öffnet aber den gespeicherten Stand: Wer ihn ausstellt,
-- kann ihn auch selbst einlösen. Sobald etwas gespeichert ist, stellt deshalb nur
-- noch die Kanzlei einen Ersatzlink aus; der Arbeitgeberkontakt ändert dann auch
-- keine Links mehr. Verbrauchte und widerrufene Links lassen sich nicht wieder
-- öffnen.
-- Die Tabelle nennt den Aussteller nicht. Noch offene Links zu Vorgängen mit
-- gespeicherten Angaben können vom Arbeitgeberkontakt stammen und werden einmalig
-- widerrufen; die Kanzlei stellt bei Bedarf neu aus.
BEGIN;

CREATE FUNCTION app.payroll_employee_part_started(pid UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
 IF NOT app.payroll_staff_intake(pid) AND NOT app.payroll_employer_access(pid) THEN RAISE EXCEPTION 'Payroll access denied'; END IF;
 RETURN EXISTS(SELECT 1 FROM public.payroll_employee_data d WHERE d.intake_id=pid AND d.answers<>'{}'::jsonb)
  OR EXISTS(SELECT 1 FROM public.payroll_attachment a WHERE a.intake_id=pid AND a.audience='EMPLOYEE');
END $$;

REVOKE ALL ON FUNCTION app.payroll_employee_part_started(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.payroll_employee_part_started(UUID) TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.payroll_guard_employee_invite()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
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
END $$;

REVOKE ALL ON FUNCTION app.payroll_guard_employee_invite() FROM PUBLIC;

CREATE TRIGGER payroll_employee_invite_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_employee_invite
FOR EACH ROW EXECUTE FUNCTION app.payroll_guard_employee_invite();

UPDATE public.payroll_employee_invite v
   SET revoked_at = CURRENT_TIMESTAMP
 WHERE v.revoked_at IS NULL
   AND v.redeemed_at IS NULL
   AND (
     EXISTS(SELECT 1 FROM public.payroll_employee_data d WHERE d.intake_id=v.intake_id AND d.answers<>'{}'::jsonb)
     OR EXISTS(SELECT 1 FROM public.payroll_attachment a WHERE a.intake_id=v.intake_id AND a.audience='EMPLOYEE')
   );

COMMIT;
