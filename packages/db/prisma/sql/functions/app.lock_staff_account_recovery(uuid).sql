CREATE OR REPLACE FUNCTION app.lock_staff_account_recovery(target_staff_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  target_tenant UUID := app.current_tenant_id();
BEGIN
  IF app.client_scope() IS DISTINCT FROM 'ALL' THEN
    RAISE EXCEPTION 'Staff-Recovery-Lock ist fuer diesen Akteur nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."staff_user" target
     WHERE target."id" = target_staff_user_id AND target."tenant_id" = target_tenant
  ) THEN
    RAISE EXCEPTION 'Staff-Recovery-Ziel ist fuer diesen Tenant nicht zulaessig.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'staff-hardware-auth:' || target_tenant::TEXT || ':' || target_staff_user_id::TEXT,
      0
    )
  );
END;
$function$;
