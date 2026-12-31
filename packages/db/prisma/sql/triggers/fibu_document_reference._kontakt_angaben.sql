CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.fibu_document_reference FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
