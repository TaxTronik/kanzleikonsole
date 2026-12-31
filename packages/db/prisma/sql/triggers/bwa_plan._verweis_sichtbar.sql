CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF base_period_id ON public.bwa_plan FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('base_period_id', 'bwa_period');
