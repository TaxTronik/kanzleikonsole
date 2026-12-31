CREATE TRIGGER _kontakt_angaben BEFORE INSERT ON public.portal_inbox_thread FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,last_message_at}');
