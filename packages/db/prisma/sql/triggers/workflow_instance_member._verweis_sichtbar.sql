CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF staff_id ON public.workflow_instance_member FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('staff_id', 'staff_user');
