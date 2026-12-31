CREATE OR REPLACE FUNCTION app.n8n_callback_connection(p_key_id uuid)
 RETURNS TABLE(id uuid, tenant_id uuid, enabled boolean, callback_token_hash text, callback_scopes text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN QUERY
    SELECT verbindung.id, verbindung.tenant_id, verbindung.enabled,
           verbindung.callback_token_hash, verbindung.callback_scopes
      FROM public.n8n_connection verbindung
     WHERE verbindung.callback_key_id = p_key_id;
END;
$function$;
