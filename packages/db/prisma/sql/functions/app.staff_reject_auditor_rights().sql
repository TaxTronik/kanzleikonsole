CREATE OR REPLACE FUNCTION app.staff_reject_auditor_rights()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1 FROM public.staff_user s
   WHERE s.id = NEW.staff_user_id AND s.account_kind = 'FIBU_AUDITOR';
  IF FOUND THEN
    RAISE EXCEPTION 'auditor accounts hold no roles or permissions' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
