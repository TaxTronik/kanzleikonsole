CREATE TRIGGER "90_notification_forget_reads" AFTER UPDATE OF created_at ON public.notification FOR EACH ROW WHEN ((new.staff_id IS NULL)) EXECUTE FUNCTION app.notification_forget_reads();
