CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF gwg_check_id ON public.gwg_onboarding_invite FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('gwg_check_id', 'gwg_check');
