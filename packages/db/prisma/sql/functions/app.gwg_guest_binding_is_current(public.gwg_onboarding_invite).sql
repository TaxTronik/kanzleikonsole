CREATE OR REPLACE FUNCTION app.gwg_guest_binding_is_current(p_invite public.gwg_onboarding_invite)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_check public.gwg_check;
BEGIN
  PERFORM 1 FROM public.client mandant
    WHERE mandant.id = p_invite.client_id
      AND mandant.tenant_id = p_invite.tenant_id
      AND mandant.mandate_ended_at IS NULL
      AND mandant.anonymized_at IS NULL;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  SELECT * INTO v_check
    FROM public.gwg_check pruefung
   WHERE pruefung.tenant_id = p_invite.tenant_id
     AND pruefung.client_id = p_invite.client_id
   ORDER BY pruefung.created_at DESC, pruefung.id DESC
   LIMIT 1;

  IF p_invite.gwg_check_id IS NULL THEN
    RETURN v_check.id IS NULL
      AND p_invite.bound_check_revision IS NULL
      AND COALESCE(p_invite.bound_client_revision
                     = app.gwg_invite_client_revision(p_invite.client_id), FALSE);
  END IF;
  RETURN COALESCE(
    p_invite.bound_client_revision IS NULL
    AND v_check.id = p_invite.gwg_check_id
    AND v_check.status = 'DRAFT'
    AND v_check.verified_at IS NULL
    AND v_check.destroyed_at IS NULL
    AND p_invite.bound_check_revision IN (
      app.gwg_invite_check_revision(v_check.id, 'v3'),
      app.gwg_invite_check_revision(v_check.id, 'v2')), FALSE);
END;
$function$;
