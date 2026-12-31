CREATE OR REPLACE FUNCTION app.destroy_gwg_check(p_check_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  check_tenant UUID;
  check_client UUID;
  lifecycle_lock_key TEXT;
BEGIN
  -- Die Löschliste führt die Leitung (requireAdmin) oder das System. Allen anderen und zu
  -- Vorgängen anderer Kanzleien antwortet die Funktion wie zu einem unbekannten Vorgang.
  IF app.client_scope() IS DISTINCT FROM 'ALL' THEN
    RAISE EXCEPTION 'GwG-Pruefung nicht gefunden.' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT gc."tenant_id", gc."client_id"
    INTO check_tenant, check_client
    FROM public."gwg_check" gc
   WHERE gc."id" = p_check_id
     AND gc."tenant_id" = app.current_tenant_id();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'GwG-Pruefung nicht gefunden.' USING ERRCODE = 'no_data_found';
  END IF;

  lifecycle_lock_key :=
    'gwg-check-lifecycle:' || check_tenant::TEXT || ':' || check_client::TEXT;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(lifecycle_lock_key, 0)
  );

  RETURN app.destroy_gwg_check_locked_impl(p_check_id);
END;
$function$;
