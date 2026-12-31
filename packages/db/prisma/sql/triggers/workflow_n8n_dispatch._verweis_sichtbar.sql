CREATE TRIGGER _verweis_sichtbar BEFORE INSERT OR UPDATE OF outbox_id ON public.workflow_n8n_dispatch FOR EACH ROW EXECUTE FUNCTION app.guard_sichtbare_verweise('outbox_id', 'n8n_outbox');
