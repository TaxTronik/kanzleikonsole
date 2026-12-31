CREATE OR REPLACE FUNCTION app.client_scope()
 RETURNS text
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  -- ALL: alle Mandanten der Kanzlei. EXCEPT: alle außer app.client_scope_list().
  -- ONLY: nur diese. NULL: keiner.
  SELECT CASE app.current_actor_type()
    WHEN 'SYSTEM' THEN
      CASE WHEN app.current_tenant_id() IS NOT NULL THEN 'ALL' END
    WHEN 'STAFF' THEN (
      SELECT CASE
        WHEN EXISTS (
          SELECT 1 FROM public.staff_role role
           WHERE role.staff_user_id = staff.id AND role.role IN ('ADMIN', 'PARTNER')
        ) THEN 'ALL'
        WHEN EXISTS (
          SELECT 1 FROM public.tenant_setting setting
           WHERE setting.tenant_id = staff.tenant_id
             AND setting.key = 'access'
             AND setting.value ->> 'clientAccessMode' = 'RESTRICTED'
        ) THEN 'ONLY'
        ELSE 'EXCEPT'
      END
        FROM public.staff_user staff
       WHERE staff.id = app.current_actor_id()
         AND staff.tenant_id = app.current_tenant_id()
         AND staff.active
         AND staff.account_kind = 'STAFF'
    )
  END
$function$;
