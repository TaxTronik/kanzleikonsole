CREATE OR REPLACE FUNCTION app.poa_signing_notify(p_poa public.power_of_attorney)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_empfaenger uuid[];
  v_stand jsonb := p_poa.signing_content_snapshot::jsonb;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.tenant_setting einstellung
     WHERE einstellung.tenant_id = p_poa.tenant_id
       AND einstellung.key = 'modules'
       AND einstellung.value ->> 'poaMode' = 'OFF') THEN
    RETURN;
  END IF;

  IF app.notification_recipient_has_access(
       p_poa.tenant_id, p_poa.created_by_staff, p_poa.client_id) THEN
    v_empfaenger := ARRAY[p_poa.created_by_staff];
  ELSE
    SELECT array_agg(DISTINCT zustaendig.staff_id) INTO v_empfaenger
      FROM public.client_responsibility zustaendig
     WHERE zustaendig.tenant_id = p_poa.tenant_id
       AND zustaendig.client_id = p_poa.client_id
       AND zustaendig.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
       AND app.notification_recipient_has_access(
             p_poa.tenant_id, zustaendig.staff_id, p_poa.client_id);
    IF v_empfaenger IS NULL THEN
      SELECT array_agg(leitung.staff_id) INTO v_empfaenger
        FROM app.client_management_recipients(p_poa.client_id) leitung;
    END IF;
  END IF;

  INSERT INTO public.notification (
    tenant_id, client_id, staff_id, kind, title, body, href, resource_type, resource_id,
    created_at
  )
  SELECT p_poa.tenant_id, p_poa.client_id, empfaenger, 'POA_SIGNED',
         'Vollmacht „' || (v_stand ->> 'subject') || '" wurde unterschrieben',
         (v_stand ->> 'signerName') || ' (' || (v_stand ->> 'signerEmail')
           || ') hat soeben unterzeichnet.',
         '/staff/poa/' || p_poa.id::text, 'power_of_attorney', p_poa.id::text,
         clock_timestamp() AT TIME ZONE 'UTC'
    FROM unnest(COALESCE(v_empfaenger, ARRAY[NULL::uuid])) empfaenger;
END;
$function$;
