CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by ON public.mandate_structure_version FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by', 'staff_user');
