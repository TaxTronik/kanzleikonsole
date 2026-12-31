CREATE OR REPLACE FUNCTION app.gwg_guest_document_ids(p_invite public.gwg_onboarding_invite)
 RETURNS TABLE(document_id uuid, uploaded boolean, geprueft boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT dokument.id, TRUE, bool_or(fassung.scan_status = 'CLEAN')
    FROM public.document dokument
    JOIN public.document_version fassung ON fassung.document_id = dokument.id
   WHERE dokument.gwg_onboarding_invite_id = p_invite.id
     AND dokument.tenant_id = p_invite.tenant_id
     AND fassung.scan_status IN ('PENDING', 'CLEAN')
   GROUP BY dokument.id
  UNION ALL
  SELECT nachweis.document_id, FALSE, TRUE
    FROM public.gwg_id_document nachweis
   WHERE nachweis.gwg_check_id = p_invite.gwg_check_id
     AND nachweis.superseded_at IS NULL
     AND nachweis.document_id IS NOT NULL
$function$;
