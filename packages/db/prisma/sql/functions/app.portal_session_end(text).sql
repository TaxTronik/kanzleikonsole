CREATE OR REPLACE FUNCTION app.portal_session_end(p_secret text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  DELETE FROM public.portal_session offen
   USING public.portal_session meine
   WHERE meine.secret_hash = sha256(convert_to(p_secret, 'UTF8'))
     AND meine.expires_at > statement_timestamp()
     AND meine.origin_contact_id IN (offen.origin_contact_id, offen.contact_id)
$function$;
