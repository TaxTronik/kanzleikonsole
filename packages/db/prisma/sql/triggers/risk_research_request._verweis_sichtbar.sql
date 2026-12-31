CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF marking_id ON public.risk_research_request FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('marking_id', 'risk_marking');
