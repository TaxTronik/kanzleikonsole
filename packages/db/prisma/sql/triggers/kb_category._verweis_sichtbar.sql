CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF parent_id ON public.kb_category FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('parent_id', 'kb_category');
