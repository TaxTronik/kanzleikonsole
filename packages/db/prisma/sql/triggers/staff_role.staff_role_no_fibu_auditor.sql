CREATE TRIGGER staff_role_no_fibu_auditor BEFORE INSERT OR UPDATE OF staff_user_id ON public.staff_role FOR EACH ROW EXECUTE FUNCTION app.staff_reject_auditor_rights();
