CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.payroll_employee_invite FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,redeemed_at,revoked_at}');
