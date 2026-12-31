CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.client_master_change_request FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
