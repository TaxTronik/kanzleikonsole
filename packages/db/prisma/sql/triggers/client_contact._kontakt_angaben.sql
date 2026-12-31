CREATE TRIGGER _kontakt_angaben BEFORE UPDATE ON public.client_contact FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{}');
