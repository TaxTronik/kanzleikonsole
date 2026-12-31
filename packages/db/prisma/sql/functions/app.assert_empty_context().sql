CREATE OR REPLACE FUNCTION app.assert_empty_context()
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF app.current_tenant_id() IS DISTINCT FROM '00000000-0000-0000-0000-000000000000'::uuid
     OR app.current_actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Nur ohne Kanzlei und Person im Kontext aufrufbar.'
      USING ERRCODE = '42501', DETAIL = 'empty_context_required';
  END IF;
END;
$function$;
