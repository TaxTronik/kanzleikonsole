CREATE TRIGGER _portalzeile_groesse BEFORE INSERT OR UPDATE ON public.storage_orphan FOR EACH ROW WHEN ((SESSION_USER = 'taxtronik_portal'::name)) EXECUTE FUNCTION app.guard_portalzeile_groesse();
