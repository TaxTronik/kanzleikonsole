CREATE OR REPLACE FUNCTION app.portal_staff_names(p_staff_ids uuid[])
 RETURNS TABLE(staff_id uuid, full_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT person.id, person.full_name
    FROM public.staff_user person
   WHERE app.portal_eigener_mandant() IS NOT NULL
     AND person.tenant_id = app.current_tenant_id()
     AND person.id = ANY (p_staff_ids)
$function$;
