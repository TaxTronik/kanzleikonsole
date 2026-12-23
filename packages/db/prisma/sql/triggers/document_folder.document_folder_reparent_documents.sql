CREATE TRIGGER document_folder_reparent_documents BEFORE DELETE ON public.document_folder FOR EACH ROW EXECUTE FUNCTION app.reparent_deleted_folder_documents();
