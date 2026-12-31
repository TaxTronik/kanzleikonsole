CREATE OR REPLACE FUNCTION app.guest_context(p_tenant_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM app.clear_guard_markers(),
          set_config('app.portal_session', '', TRUE),
          set_config('app.current_tenant_id', p_tenant_id::text, TRUE),
          set_config('app.current_actor_id', '', TRUE),
          set_config('app.current_actor_type', 'PORTAL_GAST', TRUE);
END;
$function$;
