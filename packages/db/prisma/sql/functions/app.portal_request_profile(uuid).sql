CREATE OR REPLACE FUNCTION app.portal_request_profile(p_request_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT profil.contact_id
    FROM app.portal_profiles() profil
    JOIN public.request anforderung ON anforderung.client_id = profil.client_id
   -- Fragt zuerst nach dem Zugang; sonst verriete die Ablehnung, dass es die Anforderung gibt.
   WHERE app.portal_eigener_mandant() IS NOT NULL AND anforderung.id = p_request_id
   LIMIT 1
$function$;
