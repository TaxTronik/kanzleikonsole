CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.bwa_plan FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('name', 'notes', 'status', 'updated_by', 'updated_by_type');
