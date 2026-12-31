CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF attachment_id ON public.payroll_export FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('attachment_id', 'payroll_attachment');
