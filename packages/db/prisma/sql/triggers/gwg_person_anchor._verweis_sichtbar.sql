CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF natural_client_id ON public.gwg_person_anchor FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('natural_client_id', 'client');
