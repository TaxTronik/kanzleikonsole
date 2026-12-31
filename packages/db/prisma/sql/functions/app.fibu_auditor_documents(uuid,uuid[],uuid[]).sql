CREATE OR REPLACE FUNCTION app.fibu_auditor_documents(p_client_id uuid, p_document_ids uuid[], p_abholung_ids uuid[])
 RETURNS TABLE(document_id uuid, document_version_id uuid, abholung_id uuid, title text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT document.id, reference.document_version_id, reference.fibu_abholung_id,
         document.title::text
    FROM public.fibu_document_reference reference
    JOIN public.document document
      ON document.id = reference.document_id
     AND document.tenant_id = reference.tenant_id
     AND document.client_id = reference.client_id
    JOIN public.client client ON client.id = reference.client_id
   WHERE reference.tenant_id = app.fibu_auditor_tenant()
     AND reference.client_id = p_client_id
     AND reference.released_at IS NULL
     AND (reference.document_id = ANY (p_document_ids)
          OR reference.fibu_abholung_id = ANY (p_abholung_ids))
     AND document.deleted_at IS NULL
     AND NOT document.requires_payroll_access
     AND client.anonymized_at IS NULL
$function$;
