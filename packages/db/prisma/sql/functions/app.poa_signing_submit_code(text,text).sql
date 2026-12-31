CREATE OR REPLACE FUNCTION app.poa_signing_submit_code(p_token_hash text, p_code_hash text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_vollmacht public.power_of_attorney;
BEGIN
  IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  SELECT * INTO v_vollmacht FROM app.poa_signing_lock(p_token_hash);
  -- Ein abgelaufener Code zählt nicht als Fehlversuch.
  IF NOT FOUND
     OR v_vollmacht.signing_otp_hash IS NULL
     OR v_vollmacht.signing_otp_expires_at IS NULL
     OR v_vollmacht.signing_otp_expires_at <= clock_timestamp() AT TIME ZONE 'UTC'
     OR v_vollmacht.signing_otp_attempts >= 5
     OR v_vollmacht.signing_otp_attempts_total >= 15 THEN
    RETURN NULL;
  END IF;

  UPDATE public.poa_signing_code anforderung
     SET attempt_hashes = attempt_hashes || p_code_hash,
         attempt_transactions = attempt_transactions || pg_current_xact_id()::text::bigint
   WHERE anforderung.id = app.poa_signing_active_request(p_token_hash);
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.power_of_attorney vollmacht
     SET signing_otp_attempts = vollmacht.signing_otp_attempts + 1,
         signing_otp_attempts_total = vollmacht.signing_otp_attempts_total + 1,
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE vollmacht.id = v_vollmacht.id;
  RETURN v_vollmacht.id;
END;
$function$;
