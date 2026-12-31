CREATE OR REPLACE FUNCTION app.client_management_recipients(p_client_id uuid)
 RETURNS TABLE(staff_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT person.id
    FROM public.staff_user person
   WHERE person.tenant_id = app.current_tenant_id()
     AND EXISTS (
       SELECT 1 FROM public.staff_role rolle
        WHERE rolle.staff_user_id = person.id AND rolle.role IN ('ADMIN', 'PARTNER')
     )
     AND app.notification_recipient_has_access(person.tenant_id, person.id, p_client_id)
   ORDER BY person.id
$function$;
