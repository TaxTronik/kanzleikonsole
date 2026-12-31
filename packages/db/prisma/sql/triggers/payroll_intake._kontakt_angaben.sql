CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.payroll_intake FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{employer_confirmed_at}');
