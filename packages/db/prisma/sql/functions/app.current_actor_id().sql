CREATE OR REPLACE FUNCTION app.current_actor_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF session_user = 'taxtronik_portal' THEN
    RETURN (SELECT sitzung.contact_id FROM app.portal_session_current() sitzung);
  END IF;
  RETURN nullif(current_setting('app.current_actor_id', TRUE), '')::uuid;
END;
$function$;
