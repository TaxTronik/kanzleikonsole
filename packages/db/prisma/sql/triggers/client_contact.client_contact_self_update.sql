CREATE TRIGGER client_contact_self_update BEFORE UPDATE ON public.client_contact FOR EACH ROW EXECUTE FUNCTION app.guard_client_contact_self_update();
