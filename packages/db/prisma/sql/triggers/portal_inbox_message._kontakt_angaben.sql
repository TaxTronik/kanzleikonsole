CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.portal_inbox_message FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at}');
