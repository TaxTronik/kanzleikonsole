CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF predecessor_check_id ON public.gwg_check FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('predecessor_check_id', 'gwg_check');
