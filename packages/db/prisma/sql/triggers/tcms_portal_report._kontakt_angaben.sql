CREATE TRIGGER _kontakt_angaben BEFORE INSERT OR UPDATE ON public.tcms_portal_report FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_angaben('{created_at,sent_at,last_attempt_at}');
