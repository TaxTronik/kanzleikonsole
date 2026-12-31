CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF run_id ON public.screening_review FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('run_id', 'screening_run');
