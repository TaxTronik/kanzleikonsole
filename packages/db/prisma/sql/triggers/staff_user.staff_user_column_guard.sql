CREATE TRIGGER staff_user_column_guard BEFORE UPDATE ON public.staff_user FOR EACH ROW EXECUTE FUNCTION app.staff_guard_account_columns();
