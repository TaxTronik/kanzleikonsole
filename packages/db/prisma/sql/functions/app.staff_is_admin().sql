CREATE OR REPLACE FUNCTION app.staff_is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.staff_user staff
      JOIN public.staff_role role ON role.staff_user_id = staff.id AND role.role = 'ADMIN'
     WHERE app.current_actor_type() = 'STAFF'
       AND staff.id = app.current_actor_id()
       AND staff.tenant_id = app.current_tenant_id()
       AND staff.active
       AND staff.account_kind = 'STAFF'
  )
$function$;
