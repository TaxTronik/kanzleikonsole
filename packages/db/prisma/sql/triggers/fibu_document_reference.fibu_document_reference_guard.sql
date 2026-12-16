CREATE TRIGGER fibu_document_reference_guard BEFORE INSERT OR UPDATE ON public.fibu_document_reference FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_document_reference();
