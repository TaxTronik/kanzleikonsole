CREATE OR REPLACE FUNCTION app.payroll_guard_attachment_discard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
 IF app.current_actor_type() IN ('STAFF','CLIENT_CONTACT') AND (
   OLD.status<>'PENDING'
   OR EXISTS(SELECT 1 FROM public.payroll_export e WHERE e.attachment_id=OLD.id)
 ) THEN RAISE EXCEPTION 'Only open payroll uploads can be discarded'; END IF;
 RETURN OLD;
END $function$;
