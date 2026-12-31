CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by_staff ON public.client_handover FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by_staff', 'staff_user');
