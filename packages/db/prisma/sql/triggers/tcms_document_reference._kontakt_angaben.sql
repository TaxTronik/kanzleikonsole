CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.tcms_document_reference FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,released_at}', '{released_by}');
