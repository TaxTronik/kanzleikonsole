CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.request FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('status');
