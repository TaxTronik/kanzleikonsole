CREATE OR REPLACE FUNCTION app.fibu_auditor_tenant()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT staff.tenant_id
    FROM public.staff_user staff
   WHERE app.current_actor_type() = 'STAFF'
     AND staff.id = app.current_actor_id()
     AND staff.tenant_id = app.current_tenant_id()
     AND staff.active
     AND staff.account_kind = 'FIBU_AUDITOR'
$function$;
