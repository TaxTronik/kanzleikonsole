CREATE TRIGGER document_version_mime_type_protect BEFORE UPDATE OF mime_type ON public.document_version FOR EACH ROW EXECUTE FUNCTION app.protect_document_version_mime_type();
