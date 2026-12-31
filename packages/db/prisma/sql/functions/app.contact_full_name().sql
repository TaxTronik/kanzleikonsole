CREATE OR REPLACE FUNCTION app.contact_full_name()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT kontakt.full_name FROM public.client_contact kontakt
   WHERE kontakt.id = app.current_actor_id()
     AND kontakt.tenant_id = app.current_tenant_id()
     AND app.current_actor_type() = 'CLIENT_CONTACT';
$function$;
