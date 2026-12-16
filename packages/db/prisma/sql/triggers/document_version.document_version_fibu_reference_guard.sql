CREATE TRIGGER document_version_fibu_reference_guard BEFORE INSERT ON public.document_version FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_referenced_document_version();
