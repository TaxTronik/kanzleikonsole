CREATE OR REPLACE FUNCTION app.portal_lock_document(p_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  -- Vor der Suche: Sonst scheiterte ein gesperrter Kontakt nur an vorhandenen Dokumenten.
  v_client_id UUID := app.portal_eigener_mandant();
BEGIN
  PERFORM 1 FROM public.document dokument
    WHERE dokument.id = p_document_id
      AND dokument.tenant_id = app.current_tenant_id()
      AND dokument.client_id = v_client_id
      FOR NO KEY UPDATE;
END;
$function$;
