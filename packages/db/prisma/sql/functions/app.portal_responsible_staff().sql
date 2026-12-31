CREATE OR REPLACE FUNCTION app.portal_responsible_staff()
 RETURNS TABLE(role public.client_responsibility_role, staff_id uuid, full_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT zustaendig.role, person.id, person.full_name
    FROM public.client_responsibility zustaendig
    JOIN public.staff_user person
      ON person.id = zustaendig.staff_id AND person.tenant_id = zustaendig.tenant_id
   WHERE zustaendig.tenant_id = app.current_tenant_id()
     AND zustaendig.client_id = app.portal_eigener_mandant()
     AND person.active
     AND (
       zustaendig.role = 'HAUPTBEARBEITER'
       OR (
         zustaendig.role = 'BERUFSTRAEGER'
         AND person.is_professional
         AND EXISTS (SELECT 1 FROM public.staff_role rolle WHERE rolle.staff_user_id = person.id)
       )
     )
   ORDER BY zustaendig.created_at, zustaendig.staff_id
$function$;
