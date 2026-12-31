CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.document FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('title');
