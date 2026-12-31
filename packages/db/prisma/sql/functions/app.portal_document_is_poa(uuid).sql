CREATE OR REPLACE FUNCTION app.portal_document_is_poa(p_document_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.power_of_attorney vollmacht
     WHERE vollmacht.document_id = p_document_id
       AND vollmacht.tenant_id = app.current_tenant_id()
       AND vollmacht.client_id = app.portal_eigener_mandant()
  )
$function$;
