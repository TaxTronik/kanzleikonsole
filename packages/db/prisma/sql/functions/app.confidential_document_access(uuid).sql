CREATE OR REPLACE FUNCTION app.confidential_document_access(p_tenant_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_tenant_id = app.current_tenant_id() AND (
    app.current_actor_type() = 'SYSTEM'
    OR (
      app.current_actor_type() = 'STAFF'
      AND EXISTS (
        SELECT 1
          FROM public.staff_user s
          JOIN public.staff_role r ON r.staff_user_id = s.id
         WHERE s.id = app.current_actor_id() AND s.tenant_id = p_tenant_id AND s.active
           AND r.role IN ('ADMIN', 'PARTNER')
      )
    )
  )
$function$;
