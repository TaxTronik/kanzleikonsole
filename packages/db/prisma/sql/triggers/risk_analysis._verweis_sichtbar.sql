CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id ON public.risk_analysis FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document');
