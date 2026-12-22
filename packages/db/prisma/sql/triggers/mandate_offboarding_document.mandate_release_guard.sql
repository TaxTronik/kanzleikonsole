CREATE TRIGGER mandate_release_guard BEFORE DELETE OR UPDATE ON public.mandate_offboarding_document FOR EACH ROW EXECUTE FUNCTION app.guard_mandate_release();
