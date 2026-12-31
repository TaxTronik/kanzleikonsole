CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.portal_inbox_upload_batch FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,consumed_at,discarded_at}');
