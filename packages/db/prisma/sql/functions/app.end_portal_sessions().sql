CREATE OR REPLACE FUNCTION app.end_portal_sessions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  DELETE FROM public.portal_session sitzung
   USING public.client_contact kontakt
   WHERE kontakt.id IN (sitzung.contact_id, sitzung.origin_contact_id)
     AND CASE TG_TABLE_NAME WHEN 'client' THEN kontakt.client_id ELSE kontakt.id END = NEW.id;
  RETURN NULL;
END;
$function$;
