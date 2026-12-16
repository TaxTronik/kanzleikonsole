CREATE TRIGGER fibu_document_reference_no_delete BEFORE DELETE ON public.fibu_document_reference FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_document_reference_delete();
