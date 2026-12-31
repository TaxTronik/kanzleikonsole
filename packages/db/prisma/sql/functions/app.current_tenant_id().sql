CREATE OR REPLACE FUNCTION app.current_tenant_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_kanzlei uuid;
BEGIN
  IF session_user = 'taxtronik_portal' THEN
    SELECT sitzung.tenant_id INTO v_kanzlei FROM app.portal_session_current() sitzung;
    IF FOUND THEN RETURN v_kanzlei; END IF;
  END IF;
  RETURN nullif(current_setting('app.current_tenant_id', TRUE), '')::uuid;
END;
$function$;
