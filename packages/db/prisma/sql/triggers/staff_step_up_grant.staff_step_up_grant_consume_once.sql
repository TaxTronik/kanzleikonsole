CREATE TRIGGER staff_step_up_grant_consume_once BEFORE UPDATE ON public.staff_step_up_grant FOR EACH ROW EXECUTE FUNCTION app.staff_step_up_grant_consume_once();
