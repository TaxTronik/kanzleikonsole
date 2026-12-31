CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.request_response FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
