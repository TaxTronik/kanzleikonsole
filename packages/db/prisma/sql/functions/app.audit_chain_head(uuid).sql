CREATE OR REPLACE FUNCTION app.audit_chain_head(p_tenant_id uuid)
 RETURNS TABLE(last_id bigint, last_hash bytea)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Anmeldung, Wartung und Worker schreiben über die Owner-Verbindung, teils ohne
  -- Kontext. session_user, weil current_user hier der Eigentümer der Funktion ist.
  IF p_tenant_id IS NULL
     OR (p_tenant_id IS DISTINCT FROM app.current_tenant_id() AND NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles rolle
        WHERE rolle.rolname = session_user AND (rolle.rolsuper OR rolle.rolbypassrls)
     )) THEN
    RAISE EXCEPTION 'Prüfkette gehört nicht zur Kanzlei des Kontexts'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT letztes.id, letztes.this_hash
      FROM (SELECT) AS eine_zeile
      LEFT JOIN LATERAL (
        SELECT ereignis.id, ereignis.this_hash
          FROM public.audit_log ereignis
         WHERE ereignis.tenant_id = p_tenant_id
         ORDER BY ereignis.id DESC
         LIMIT 1
      ) letztes ON TRUE;
END;
$function$;
