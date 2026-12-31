CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.client_interaction FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('status', 'response', 'message', 'responded_at');
