CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.document FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,shared_with_client_at}');
