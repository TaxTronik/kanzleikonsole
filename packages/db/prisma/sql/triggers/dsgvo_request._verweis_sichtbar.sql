CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF result_document_id ON public.dsgvo_request FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('result_document_id', 'document');
