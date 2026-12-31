CREATE OR REPLACE FUNCTION app.gwg_guest_notify_submission(p_invite public.gwg_onboarding_invite, p_client_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_empfaenger UUID[];
  v_person UUID;
  v_text TEXT := replace(regexp_replace(
    p_client_name || ' hat GwG-Angaben und Unterlagen übermittelt.',
    '[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]',
    '', 'g'), '<', '‹');
BEGIN
  v_empfaenger := ARRAY(
    SELECT zustaendig.staff_id
      FROM public.client_responsibility zustaendig
     WHERE zustaendig.tenant_id = p_invite.tenant_id
       AND zustaendig.client_id = p_invite.client_id
       AND zustaendig.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
     GROUP BY zustaendig.staff_id
    HAVING app.notification_recipient_has_access(
             p_invite.tenant_id, zustaendig.staff_id, p_invite.client_id)
     ORDER BY min(zustaendig.created_at), zustaendig.staff_id);
  IF cardinality(v_empfaenger) = 0 THEN
    v_empfaenger := ARRAY(
      SELECT leitung.staff_id FROM app.client_management_recipients(p_invite.client_id) leitung);
  END IF;
  IF cardinality(v_empfaenger) = 0 THEN v_empfaenger := ARRAY[NULL::uuid]; END IF;

  FOREACH v_person IN ARRAY v_empfaenger LOOP
    -- Dieselbe Sperre wie upsertNotificationTx (packages/db).
    PERFORM pg_advisory_xact_lock(hashtextextended(
      concat('notify:', p_invite.tenant_id, ':', v_person,
             ':GWG_ONBOARDING_SUBMITTED:gwg_onboarding_invite:', p_invite.id), 0));
    UPDATE public.notification hinweis
       SET title = 'GwG-Onboarding eingereicht', body = v_text,
           href = '/staff/clients/' || p_invite.client_id::text || '/gwg',
           created_at = clock_timestamp() AT TIME ZONE 'UTC'
     WHERE hinweis.id = (
       SELECT offen.id FROM public.notification offen
        WHERE offen.tenant_id = p_invite.tenant_id
          AND offen.staff_id IS NOT DISTINCT FROM v_person
          AND offen.kind = 'GWG_ONBOARDING_SUBMITTED'
          AND offen.resource_type = 'gwg_onboarding_invite'
          AND offen.resource_id = p_invite.id::text
          AND offen.read_at IS NULL
        LIMIT 1);
    IF NOT FOUND THEN
      INSERT INTO public.notification (
        tenant_id, staff_id, kind, title, body, href, resource_type, resource_id)
      VALUES (
        p_invite.tenant_id, v_person, 'GWG_ONBOARDING_SUBMITTED', 'GwG-Onboarding eingereicht',
        v_text, '/staff/clients/' || p_invite.client_id::text || '/gwg',
        'gwg_onboarding_invite', p_invite.id::text);
    END IF;
  END LOOP;
END;
$function$;
