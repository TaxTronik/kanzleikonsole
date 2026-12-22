CREATE OR REPLACE FUNCTION app.risk_analysis_documents_visible(p_tenant_id uuid, p_analysis_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_tenant_id = app.current_tenant_id() AND (
    app.current_actor_type() IN ('SYSTEM', 'CLIENT_CONTACT')
    OR NOT EXISTS (
      SELECT 1 FROM public.risk_analysis a
       WHERE a.id = p_analysis_id AND a.tenant_id = p_tenant_id AND a.vertraulich
    )
    OR EXISTS (
      SELECT 1
        FROM public.risk_analysis a
        JOIN public.staff_user s
          ON s.id = app.current_actor_id() AND s.tenant_id = a.tenant_id AND s.active
       WHERE a.id = p_analysis_id AND a.tenant_id = p_tenant_id
         AND (
           EXISTS (
             SELECT 1 FROM public.staff_role r
              WHERE r.staff_user_id = s.id AND r.role IN ('ADMIN', 'PARTNER')
           )
           OR EXISTS (
             SELECT 1 FROM public.client_responsibility c
              WHERE c.tenant_id = a.tenant_id AND c.client_id = a.client_id
                AND c.staff_id = s.id AND c.role IN ('HAUPTBEARBEITER', 'BERUFSTRAEGER')
           )
         )
    )
  )
$function$;
