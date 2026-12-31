CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF default_skill_id ON public.workflow_template FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('default_skill_id', 'staff_skill');
