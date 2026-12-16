CREATE TRIGGER "00_guard_fibu_abholung" BEFORE UPDATE ON public.fibu_abholung FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_abholung();
