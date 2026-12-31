CREATE OR REPLACE FUNCTION app.portal_lock_document(p_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1 FROM public.document dokument
    WHERE dokument.id = p_document_id
      AND dokument.tenant_id = app.current_tenant_id()
      AND dokument.client_id = app.portal_eigener_mandant()
      FOR NO KEY UPDATE;
END;
$function$;
