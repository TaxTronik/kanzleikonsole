CREATE OR REPLACE FUNCTION app.portal_calendar_register(p_token text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  UPDATE public.client_contact kontakt
     SET ical_token_hash = app.portal_calendar_hash(p_token, kontakt.ical_token_version)
   WHERE kontakt.id = app.current_actor_id()
     AND kontakt.client_id = app.contact_open_client_id()
     AND kontakt.ical_token_hash
           IS DISTINCT FROM app.portal_calendar_hash(p_token, kontakt.ical_token_version)
$function$;
