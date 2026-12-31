CREATE OR REPLACE FUNCTION app.client_scope()
 RETURNS text
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid := nullif(current_setting('app.current_tenant_id', TRUE), '')::uuid;
  person uuid;
  umfang text;
BEGIN
  -- ALL: alle Mandanten der Kanzlei. EXCEPT: alle außer app.client_scope_list().
  -- ONLY: nur diese. NULL: keiner.
  CASE app.current_actor_type()
    WHEN 'STAFF' THEN
      person := nullif(current_setting('app.current_actor_id', TRUE), '')::uuid;
      SELECT CASE
        WHEN EXISTS (
          SELECT 1 FROM public.staff_role role
           WHERE role.staff_user_id = person AND role.role IN ('ADMIN', 'PARTNER')
        ) THEN 'ALL'
        WHEN EXISTS (
          SELECT 1 FROM public.tenant_setting setting
           WHERE setting.tenant_id = kanzlei
             AND setting.key = 'access'
             AND setting.value ->> 'clientAccessMode' = 'RESTRICTED'
        ) THEN 'ONLY'
        ELSE 'EXCEPT'
      END
        INTO umfang
        FROM public.staff_user staff
       WHERE staff.id = person
         AND staff.tenant_id = kanzlei
         AND staff.active
         AND staff.account_kind = 'STAFF';
      RETURN umfang;
    WHEN 'SYSTEM' THEN
      RETURN CASE WHEN kanzlei IS NOT NULL THEN 'ALL' END;
    ELSE
      RETURN NULL;
  END CASE;
END;
$function$;
