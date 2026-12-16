CREATE TRIGGER staff_user_account_kind_immutable BEFORE UPDATE OF account_kind ON public.staff_user FOR EACH ROW EXECUTE FUNCTION app.staff_account_kind_immutable();
