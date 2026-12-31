CREATE OR REPLACE FUNCTION app.poa_signing_issue_code(p_request_id uuid, p_code_hash text)
 RETURNS TABLE(tenant_id uuid, client_id uuid, subject text, signer_name text, signer_email text, valid_minutes integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  c_minuten CONSTANT integer := 10;
  v_vollmacht public.power_of_attorney;
  v_stand jsonb;
  v_jetzt timestamptz;
BEGIN
  IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Hash des Bestätigungscodes fehlt' USING ERRCODE = 'check_violation';
  END IF;
  SELECT gesperrt.* INTO v_vollmacht
    FROM public.poa_signing_code anforderung
   CROSS JOIN LATERAL app.poa_signing_lock(anforderung.token_hash) gesperrt
   WHERE anforderung.id = p_request_id AND anforderung.poa_id = gesperrt.id;
  IF NOT FOUND OR v_vollmacht.signing_otp_attempts >= 5
     OR v_vollmacht.signing_otp_attempts_total >= 15 THEN
    RETURN;
  END IF;
  v_jetzt := clock_timestamp();

  UPDATE public.poa_signing_code anforderung
     SET status = 'SENDING', issued_at = v_jetzt
   WHERE anforderung.id = p_request_id
     AND anforderung.status = 'REQUESTED'
     AND anforderung.requested_at > v_jetzt - INTERVAL '2 minutes';
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.power_of_attorney vollmacht
     SET signing_otp_hash = app.poa_signing_code_hash(p_request_id, p_code_hash),
         signing_otp_expires_at = (v_jetzt AT TIME ZONE 'UTC') + make_interval(mins => c_minuten),
         signing_otp_attempts = 0,
         updated_at = v_jetzt AT TIME ZONE 'UTC'
   WHERE vollmacht.id = v_vollmacht.id;

  v_stand := v_vollmacht.signing_content_snapshot::jsonb;
  RETURN QUERY SELECT v_vollmacht.tenant_id, v_vollmacht.client_id, v_stand ->> 'subject',
                      v_stand ->> 'signerName', v_stand ->> 'signerEmail', c_minuten;
END;
$function$;
