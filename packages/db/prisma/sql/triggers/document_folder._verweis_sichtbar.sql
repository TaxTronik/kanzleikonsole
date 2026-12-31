CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF parent_id ON public.document_folder FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('parent_id', 'document_folder');
