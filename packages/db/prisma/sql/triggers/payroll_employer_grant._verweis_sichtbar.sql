CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF contact_id ON public.payroll_employer_grant FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('contact_id', 'client_contact');
