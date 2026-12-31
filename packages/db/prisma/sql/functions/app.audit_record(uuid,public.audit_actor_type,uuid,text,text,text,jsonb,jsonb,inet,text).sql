CREATE OR REPLACE FUNCTION app.audit_record(p_tenant_id uuid, p_actor_type public.audit_actor_type, p_actor_id uuid, p_action text, p_resource_type text, p_resource_id text, p_before jsonb, p_after jsonb, p_ip inet, p_user_agent text)
 RETURNS TABLE(id bigint, occurred_at timestamp with time zone, prev_hash bytea, this_hash bytea)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF (p_tenant_id = app.current_tenant_id()
      AND (app.current_actor_type() = 'SYSTEM'
           OR (p_actor_type::text = app.current_actor_type()
               AND p_actor_id = app.current_actor_id()))) IS NOT TRUE
     AND NOT EXISTS (
       SELECT 1 FROM pg_roles rolle
        WHERE rolle.rolname = COALESCE(nullif(current_setting('role'), 'none'), session_user)
          AND (rolle.rolsuper OR rolle.rolbypassrls)) THEN
    RAISE EXCEPTION 'Prüfkette: Der Eintrag gehört nicht zu Kanzlei und Person des Kontexts'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT * FROM app.audit_append(
    p_tenant_id, p_actor_type, p_actor_id, p_action, p_resource_type, p_resource_id,
    p_before, p_after, p_ip, p_user_agent);
END;
$function$;
