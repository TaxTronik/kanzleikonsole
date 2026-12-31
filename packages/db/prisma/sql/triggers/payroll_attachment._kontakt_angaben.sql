CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.payroll_attachment FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
