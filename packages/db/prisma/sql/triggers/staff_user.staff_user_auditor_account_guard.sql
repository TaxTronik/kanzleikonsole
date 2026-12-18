CREATE TRIGGER staff_user_auditor_account_guard BEFORE INSERT OR DELETE OR UPDATE ON public.staff_user FOR EACH ROW EXECUTE FUNCTION app.staff_guard_auditor_account();
