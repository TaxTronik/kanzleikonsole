CREATE TRIGGER "00_guard_fibu_systemakteur" BEFORE UPDATE ON public.fibu_systemakteur FOR EACH ROW EXECUTE FUNCTION app.guard_fibu_systemakteur();
