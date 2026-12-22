CREATE TRIGGER payroll_attachment_discard_guard BEFORE DELETE ON public.payroll_attachment FOR EACH ROW EXECUTE FUNCTION app.payroll_guard_attachment_discard();
