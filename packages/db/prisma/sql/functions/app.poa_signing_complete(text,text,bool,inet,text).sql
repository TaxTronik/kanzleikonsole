CREATE OR REPLACE FUNCTION app.poa_signing_complete(p_token_hash text, p_code_hash text, p_consent boolean, p_ip inet, p_user_agent text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE
  v_vollmacht public.power_of_attorney;
  v_stand jsonb;
  v_zeitpunkt timestamptz;
  v_browser text := left(p_user_agent, 500);
BEGIN
  IF p_code_hash IS NULL OR p_consent IS NOT TRUE THEN RETURN FALSE; END IF;
  SELECT * INTO v_vollmacht FROM app.poa_signing_lock(p_token_hash);
  IF NOT FOUND THEN RETURN FALSE; END IF;
  PERFORM app.guest_context(v_vollmacht.tenant_id);
  v_zeitpunkt := date_trunc('milliseconds', clock_timestamp());

  IF v_vollmacht.signing_otp_hash IS NULL
     OR v_vollmacht.signing_otp_expires_at IS NULL
     OR v_vollmacht.signing_otp_expires_at <= v_zeitpunkt AT TIME ZONE 'UTC'
     OR NOT EXISTS (
       SELECT 1
         FROM public.poa_signing_code anforderung
        CROSS JOIN LATERAL unnest(anforderung.attempt_hashes, anforderung.attempt_transactions)
              AS eingabe(code_hash, transaktion)
        WHERE anforderung.id = app.poa_signing_active_request(p_token_hash)
          AND eingabe.code_hash = p_code_hash
          AND eingabe.transaktion <> pg_current_xact_id()::text::bigint) THEN
    RETURN FALSE;
  END IF;

  IF v_vollmacht.signing_otp_hash IS DISTINCT FROM
     app.poa_signing_code_hash(app.poa_signing_active_request(p_token_hash), p_code_hash) THEN
    -- Verbraucht: Der Link öffnet danach nichts mehr, die Kanzlei muss neu versenden.
    IF v_vollmacht.signing_otp_attempts >= 5 OR v_vollmacht.signing_otp_attempts_total >= 15 THEN
      UPDATE public.power_of_attorney vollmacht
         SET signing_token_hash = NULL,
             signing_otp_hash = NULL,
             signing_otp_attempts = 0,
             signing_otp_attempts_total = 0,
             updated_at = v_zeitpunkt AT TIME ZONE 'UTC'
       WHERE vollmacht.id = v_vollmacht.id;
    END IF;
    RETURN FALSE;
  END IF;

  v_stand := v_vollmacht.signing_content_snapshot::jsonb;
  UPDATE public.power_of_attorney vollmacht
     SET status = 'SIGNED',
         signed_at = v_zeitpunkt AT TIME ZONE 'UTC',
         signed_by_ip = p_ip,
         signed_by_user_agent = v_browser,
         signed_content_sha256 = vollmacht.signing_content_sha256,
         signed_document_version_id = vollmacht.signing_document_version_id,
         signing_token_hash = NULL,
         signing_otp_hash = NULL,
         signing_otp_attempts = 0,
         signing_otp_attempts_total = 0,
         updated_at = v_zeitpunkt AT TIME ZONE 'UTC'
   WHERE vollmacht.id = v_vollmacht.id;

  PERFORM app.audit_append(
    v_vollmacht.tenant_id,
    (CASE WHEN v_vollmacht.signer_contact_id IS NULL THEN 'SYSTEM' ELSE 'CLIENT_CONTACT' END)
      ::public.audit_actor_type,
    v_vollmacht.signer_contact_id,
    'poa.sign',
    'power_of_attorney',
    v_vollmacht.id::text,
    NULL,
    jsonb_build_object(
      'signerEmail', v_stand ->> 'signerEmail',
      'signerName', v_stand ->> 'signerName',
      'signedAt', to_char(v_zeitpunkt AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'explicitContentConsent', TRUE,
      'signedContentSha256', encode(v_vollmacht.signing_content_sha256, 'hex'),
      'signedDocumentVersionId', v_vollmacht.signing_document_version_id,
      'signedDocumentSha256', v_stand #>> '{document,sha256}',
      'snapshotSchemaVersion', v_stand -> 'schemaVersion',
      'ip', host(p_ip),
      'userAgent', v_browser),
    p_ip,
    v_browser,
    v_zeitpunkt);
  PERFORM app.poa_signing_notify(v_vollmacht);
  RETURN TRUE;
END;
$function$;
