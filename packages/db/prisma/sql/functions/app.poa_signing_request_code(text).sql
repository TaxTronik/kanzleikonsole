CREATE OR REPLACE FUNCTION app.poa_signing_request_code(p_token_hash text)
 RETURNS TABLE(request_id uuid, denied text, wait_seconds integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_vollmacht public.power_of_attorney;
  v_jetzt timestamptz;
  v_drittletzte timestamptz;
BEGIN
  SELECT * INTO v_vollmacht FROM app.poa_signing_lock(p_token_hash);
  -- Nach fünf Eingaben zum selben Code ist der Link verbraucht, auch wenn der Aufrufer das
  -- Ergebnis der letzten nicht mehr abgeholt hat.
  IF NOT FOUND OR v_vollmacht.signing_otp_attempts >= 5
     OR v_vollmacht.signing_otp_attempts_total >= 15 THEN
    RETURN;
  END IF;
  v_jetzt := clock_timestamp();

  -- Jede Anforderung zählt, auch eine gescheiterte.
  SELECT anforderung.requested_at INTO v_drittletzte
    FROM public.poa_signing_code anforderung
   WHERE anforderung.token_hash = p_token_hash
     AND anforderung.requested_at > v_jetzt - INTERVAL '15 minutes'
   ORDER BY anforderung.requested_at DESC
  OFFSET 2 LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT NULL::uuid, 'WAIT', GREATEST(1, ceil(extract(
      epoch FROM v_drittletzte + INTERVAL '15 minutes' - v_jetzt)))::integer;
    RETURN;
  END IF;

  -- Über die ganze Gültigkeit des Links. Ein sicher gescheiterter Versand zählt nicht, eine nie
  -- ausgeführte Anforderung auch nicht: Eine Störung machte den Link sonst unbrauchbar.
  IF (SELECT count(*)
        FROM public.poa_signing_code anforderung
       WHERE anforderung.token_hash = p_token_hash
         AND (anforderung.status IN ('SENDING', 'SENT', 'UNCERTAIN')
              OR (anforderung.status = 'REQUESTED'
                  AND anforderung.requested_at > v_jetzt - INTERVAL '2 minutes'))) >= 10 THEN
    RETURN QUERY SELECT NULL::uuid, 'LINK_LIMIT', NULL::integer;
    RETURN;
  END IF;

  RETURN QUERY
    INSERT INTO public.poa_signing_code (tenant_id, poa_id, token_hash, requested_at)
    VALUES (v_vollmacht.tenant_id, v_vollmacht.id, p_token_hash, v_jetzt)
    RETURNING id, NULL::text, NULL::integer;
END;
$function$;
