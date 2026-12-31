CREATE TRIGGER document_folder_area_guard BEFORE INSERT OR UPDATE OF tenant_id, client_id, parent_id ON public.document_folder FOR EACH ROW EXECUTE FUNCTION app.guard_document_folder_area();
