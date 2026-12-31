CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.client_assistance_revision FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{occurred_at}');
