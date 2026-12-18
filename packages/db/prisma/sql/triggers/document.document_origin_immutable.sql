CREATE TRIGGER document_origin_immutable BEFORE UPDATE OF origin ON public.document FOR EACH ROW WHEN ((new.origin IS DISTINCT FROM old.origin)) EXECUTE FUNCTION app.guard_document_origin();
