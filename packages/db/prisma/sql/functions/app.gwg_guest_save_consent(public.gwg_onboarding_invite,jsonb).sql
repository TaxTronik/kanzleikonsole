CREATE OR REPLACE FUNCTION app.gwg_guest_save_consent(p_invite public.gwg_onboarding_invite, p_consent jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einwilligung UUID;
  v_fassung INTEGER := (p_consent ->> 'noticeVersion')::integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'privacy.consent_options:' || p_invite.tenant_id::text, 0));
  IF p_consent ->> 'sourceRevision' IS DISTINCT FROM
     app.gwg_guest_privacy_revision(app.gwg_guest_privacy_source(p_invite.tenant_id)) THEN
    PERFORM app.gwg_guest_conflict('CONSENT_DISPLAY');
  END IF;
  IF COALESCE(btrim(p_consent ->> 'signedByName') = ''
       OR btrim(p_consent ->> 'noticeSnapshot') = ''
       OR p_consent ->> 'displayRevision' !~ '^[a-f0-9]{64}$'
       OR jsonb_typeof(p_consent -> 'selections') <> 'object'
       OR jsonb_typeof(p_consent -> 'grantedCount') <> 'number', TRUE) THEN
    PERFORM app.gwg_guest_conflict('REFERENCES');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'privacy.client_consent:' || p_invite.client_id::text, 0));
  INSERT INTO public.client_consent (
    tenant_id, client_id, notice_version, notice_snapshot, consents, source, signed_by_name, note)
  VALUES (
    p_invite.tenant_id, p_invite.client_id, v_fassung, p_consent ->> 'noticeSnapshot',
    p_consent -> 'selections', 'PORTAL', p_consent ->> 'signedByName',
    'Über GwG-Onboarding-Portal erteilt')
  RETURNING id INTO v_einwilligung;
  PERFORM app.audit_append_guest(
    'privacy.consent.grant', 'client_consent', v_einwilligung::text, NULL,
    jsonb_build_object(
      'clientId', p_invite.client_id, 'noticeVersion', v_fassung,
      'grantedCount', p_consent -> 'grantedCount', 'signedByName', p_consent -> 'signedByName',
      'source', 'PORTAL', 'displayRevision', p_consent -> 'displayRevision'));
END;
$function$;
