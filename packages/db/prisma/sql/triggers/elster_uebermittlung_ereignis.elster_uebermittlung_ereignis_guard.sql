CREATE TRIGGER elster_uebermittlung_ereignis_guard BEFORE INSERT OR DELETE OR UPDATE ON public.elster_uebermittlung_ereignis FOR EACH ROW EXECUTE FUNCTION app.guard_elster_uebermittlung_ereignis();
