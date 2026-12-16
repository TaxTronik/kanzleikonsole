CREATE TRIGGER elster_uebermittlung_guard BEFORE INSERT OR DELETE OR UPDATE ON public.elster_uebermittlung FOR EACH ROW EXECUTE FUNCTION app.guard_elster_uebermittlung();
