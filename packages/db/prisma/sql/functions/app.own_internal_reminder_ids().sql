CREATE OR REPLACE FUNCTION app.own_internal_reminder_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT ARRAY(
    SELECT reminder.id
      FROM public.staff_user staff
      JOIN public.client_reminder_assignee assignee ON assignee.staff_id = staff.id
      JOIN public.client_reminder reminder
        ON reminder.id = assignee.reminder_id
       AND reminder.tenant_id = staff.tenant_id
     WHERE app.current_actor_type() = 'STAFF'
       AND staff.id = app.current_actor_id()
       AND staff.tenant_id = app.current_tenant_id()
       AND staff.active
       AND staff.account_kind = 'STAFF'
       AND reminder.client_id IS NULL
  )
$function$;
