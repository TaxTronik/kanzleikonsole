CREATE OR REPLACE FUNCTION app.portal_staff_options()
 RETURNS TABLE(staff_id uuid, full_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT person.id, person.full_name
    FROM (SELECT app.portal_eigener_mandant() AS client_id) eigener
    JOIN public.staff_user person ON person.tenant_id = app.current_tenant_id()
   WHERE app.notification_recipient_has_access(person.tenant_id, person.id, eigener.client_id)
   ORDER BY person.full_name
$function$;
