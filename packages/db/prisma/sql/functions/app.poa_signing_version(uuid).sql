CREATE OR REPLACE FUNCTION app.poa_signing_version(p_poa_id uuid)
 RETURNS TABLE(id uuid, document_id uuid, sha256 bytea)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT fassung.id, fassung.document_id, fassung.sha256
    FROM public.power_of_attorney vollmacht
    JOIN public.document_version fassung
      ON fassung.id = vollmacht.signing_document_version_id
     AND fassung.document_id = vollmacht.document_id
   WHERE vollmacht.id = p_poa_id
     AND vollmacht.tenant_id = app.current_tenant_id()
     AND (
       app.current_actor_type() = 'SYSTEM'
       OR (
         app.current_actor_type() = 'CLIENT_CONTACT'
         AND vollmacht.signer_contact_id = app.current_actor_id()
       )
     )
$function$;
