CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.appointment_request FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,decided_at}');
