CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.document_version FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,pdf_page_count_checked_at}');
