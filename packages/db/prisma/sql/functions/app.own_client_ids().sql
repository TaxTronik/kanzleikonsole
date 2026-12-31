CREATE OR REPLACE FUNCTION app.own_client_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT ARRAY(
    SELECT DISTINCT responsibility.client_id
      FROM public.staff_user staff
      JOIN public.client_responsibility responsibility
        ON responsibility.tenant_id = staff.tenant_id
       AND responsibility.staff_id = staff.id
     WHERE app.current_actor_type() = 'STAFF'
       AND staff.id = app.current_actor_id()
       AND staff.tenant_id = app.current_tenant_id()
       AND staff.active
       AND staff.account_kind = 'STAFF'
       AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
  )
$function$;
