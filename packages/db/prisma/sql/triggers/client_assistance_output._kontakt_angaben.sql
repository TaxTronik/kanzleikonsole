CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.client_assistance_output FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,completed_at}');
