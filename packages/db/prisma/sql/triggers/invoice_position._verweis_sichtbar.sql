CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF invoice_id ON public.invoice_position FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('invoice_id', 'invoice');
