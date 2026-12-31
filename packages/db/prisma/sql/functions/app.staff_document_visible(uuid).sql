CREATE OR REPLACE FUNCTION app.staff_document_visible(p_document_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.document d
     WHERE d.id = p_document_id
       AND d.tenant_id = app.current_tenant_id()
       AND app.current_actor_type() = 'STAFF'
       AND app.notification_recipient_has_access(d.tenant_id, app.current_actor_id(), d.client_id)
       AND (NOT d.requires_payroll_access OR app.staff_has_permission('PAYROLL_MANAGE'))
       AND (NOT d.vertraulich OR app.confidential_document_access(d.tenant_id))
       AND (d.analysis_id IS NULL
         OR d.analysis_id IN (SELECT app.visible_risk_analysis_ids()))
       AND NOT EXISTS (
         SELECT 1 FROM public.mandate_artifact artefakt
          WHERE artefakt.tenant_id = d.tenant_id
            AND artefakt.document_id = d.id
            AND NOT app.mandate_artifact_sources_valid(artefakt.id))
  )
$function$;
