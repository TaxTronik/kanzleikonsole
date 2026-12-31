CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF document_id ON public.tax_filing FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('document_id', 'document');
