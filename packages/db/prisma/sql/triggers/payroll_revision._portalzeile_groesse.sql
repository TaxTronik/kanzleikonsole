CREATE TRIGGER _portalzeile_groesse BEFORE INSERT OR UPDATE ON public.payroll_revision FOR EACH ROW WHEN ((SESSION_USER = 'taxtronik_portal'::name)) EXECUTE FUNCTION app.guard_portalzeile_groesse();
