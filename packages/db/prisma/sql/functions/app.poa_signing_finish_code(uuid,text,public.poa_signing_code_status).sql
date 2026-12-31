CREATE OR REPLACE FUNCTION app.poa_signing_finish_code(p_request_id uuid, p_code_hash text, p_status public.poa_signing_code_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_poa_id uuid;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('SENT', 'UNCERTAIN', 'FAILED') THEN
    RAISE EXCEPTION 'Unbekanntes Ergebnis des Codeversands' USING ERRCODE = 'check_violation';
  END IF;
  -- Dieselbe Reihenfolge wie überall: erst die Vollmacht, dann die Anforderung.
  SELECT vollmacht.id INTO v_poa_id
    FROM public.power_of_attorney vollmacht
   WHERE vollmacht.id = (SELECT anforderung.poa_id FROM public.poa_signing_code anforderung
                          WHERE anforderung.id = p_request_id)
     FOR UPDATE;
  UPDATE public.poa_signing_code anforderung
     SET status = p_status, finished_at = clock_timestamp()
   WHERE anforderung.id = p_request_id AND anforderung.status = 'SENDING';
  IF NOT FOUND OR p_status <> 'FAILED' THEN RETURN; END IF;
  UPDATE public.power_of_attorney vollmacht
     SET signing_otp_hash = NULL,
         signing_otp_expires_at = NULL,
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE vollmacht.id = v_poa_id
     AND vollmacht.status = 'SENT'
     AND vollmacht.signing_otp_hash = app.poa_signing_code_hash(p_request_id, p_code_hash);
END;
$function$;
