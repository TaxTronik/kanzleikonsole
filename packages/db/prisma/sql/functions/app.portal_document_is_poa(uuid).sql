CREATE OR REPLACE FUNCTION app.portal_document_is_poa(p_document_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  -- Vor der Suche: Sonst scheiterte ein gesperrter Kontakt nur an vorhandenen Vollmachten.
  v_client_id UUID := app.portal_eigener_mandant();
BEGIN
  RETURN EXISTS (
    SELECT 1
      FROM public.power_of_attorney vollmacht
      JOIN public.document dokument ON dokument.id = vollmacht.document_id
     WHERE vollmacht.document_id = p_document_id
       AND vollmacht.client_id = v_client_id
       AND dokument.tenant_id = app.current_tenant_id()
       AND dokument.client_id = v_client_id
       AND NOT dokument.requires_payroll_access
       AND NOT dokument.has_mandate_artifact
       AND (dokument.shared_with_client_at IS NOT NULL
         OR dokument.form_submission_id IS NOT NULL
         OR dokument.origin = 'PORTAL_ASSISTANCE')
  );
END;
$function$;
