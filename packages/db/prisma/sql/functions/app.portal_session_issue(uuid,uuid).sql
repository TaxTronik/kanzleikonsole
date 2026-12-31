CREATE OR REPLACE FUNCTION app.portal_session_issue(p_tenant_id uuid, p_contact_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_geheimnis text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
BEGIN
  -- Abgelaufene Sitzungen räumt die nächste Anmeldung weg; eine gerade gesperrte die übernächste.
  DELETE FROM public.portal_session
   WHERE secret_hash IN (
     SELECT alt.secret_hash FROM public.portal_session alt
      WHERE alt.expires_at <= statement_timestamp()
        FOR UPDATE SKIP LOCKED);
  INSERT INTO public.portal_session (secret_hash, tenant_id, contact_id, origin_contact_id, expires_at)
  VALUES (sha256(convert_to(v_geheimnis, 'UTF8')), p_tenant_id, p_contact_id, p_contact_id,
          CURRENT_TIMESTAMP + interval '24 hours');
  RETURN v_geheimnis;
END;
$function$;
