CREATE OR REPLACE FUNCTION app.contact_client_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT contact.client_id
    FROM public.client_contact contact
   WHERE app.current_actor_type() = 'CLIENT_CONTACT'
     AND contact.id = app.current_actor_id()
     AND contact.tenant_id = app.current_tenant_id()
     AND contact.active
$function$;
