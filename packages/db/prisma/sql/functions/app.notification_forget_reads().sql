CREATE OR REPLACE FUNCTION app.notification_forget_reads()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  DELETE FROM public.notification_read WHERE notification_id = NEW.id;
  RETURN NULL;
END;
$function$;
