CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF approved_by ON public.mandate_offboarding_document FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('approved_by', 'staff_user');
