CREATE OR REPLACE FUNCTION app.current_actor_type()
 RETURNS text
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
    IF session_user = 'taxtronik_portal' THEN
        RETURN CASE WHEN EXISTS (SELECT 1 FROM app.portal_session_current())
            THEN 'CLIENT_CONTACT'
            ELSE 'PORTAL_GAST'
        END;
    END IF;
    RETURN current_setting('app.current_actor_type', TRUE);
END;
$function$;
