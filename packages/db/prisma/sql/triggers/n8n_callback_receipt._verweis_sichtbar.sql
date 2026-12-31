CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF connection_id ON public.n8n_callback_receipt FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('connection_id', 'n8n_connection');
