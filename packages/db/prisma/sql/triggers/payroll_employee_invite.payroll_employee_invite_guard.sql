CREATE TRIGGER payroll_employee_invite_guard BEFORE INSERT OR DELETE OR UPDATE ON public.payroll_employee_invite FOR EACH ROW EXECUTE FUNCTION app.payroll_guard_employee_invite();
