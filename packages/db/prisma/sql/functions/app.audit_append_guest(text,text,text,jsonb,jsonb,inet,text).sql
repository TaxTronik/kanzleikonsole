CREATE OR REPLACE FUNCTION app.audit_append_guest(p_action text, p_resource_type text, p_resource_id text, p_before jsonb, p_after jsonb, p_ip inet DEFAULT NULL::inet, p_user_agent text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT FROM app.audit_append(app.current_tenant_id(), 'CLIENT_CONTACT', NULL, p_action,
    p_resource_type, p_resource_id, p_before, p_after, p_ip, p_user_agent)
$function$;
