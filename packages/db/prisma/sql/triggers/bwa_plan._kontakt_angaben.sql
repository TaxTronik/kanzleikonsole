CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.bwa_plan FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
