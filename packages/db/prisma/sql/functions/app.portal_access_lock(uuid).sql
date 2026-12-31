CREATE OR REPLACE FUNCTION app.portal_access_lock(p_contact_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT FROM public.client_contact kontakt
    JOIN public.client mandant ON mandant.id = kontakt.client_id
   WHERE kontakt.id = p_contact_id
     FOR SHARE
$function$;
