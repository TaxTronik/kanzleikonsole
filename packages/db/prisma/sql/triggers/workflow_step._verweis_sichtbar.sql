CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF skill_id ON public.workflow_step FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('skill_id', 'staff_skill');
