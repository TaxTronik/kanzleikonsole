CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF created_by ON public.workflow_dependency FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('created_by', 'staff_user');
