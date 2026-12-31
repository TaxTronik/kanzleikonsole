CREATE TRIGGER _kontakt_spalten BEFORE UPDATE ON public.payroll_intake FOR EACH ROW EXECUTE FUNCTION app.guard_kontakt_spalten('revision', 'employer_answers', 'employer_confirmed_at', 'status');
