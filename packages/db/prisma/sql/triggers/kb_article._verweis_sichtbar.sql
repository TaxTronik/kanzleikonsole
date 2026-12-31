CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF category_id ON public.kb_article FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('category_id', 'kb_category');
