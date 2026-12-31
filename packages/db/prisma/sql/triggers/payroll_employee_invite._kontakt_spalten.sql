CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.payroll_employee_invite FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('revoked_at');
