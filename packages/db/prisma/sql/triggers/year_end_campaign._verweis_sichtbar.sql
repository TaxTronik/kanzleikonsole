CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF template_id ON public.year_end_campaign FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('template_id', 'form_template');
