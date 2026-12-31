CREATE OR REPLACE FUNCTION app.gwg_guest_start_review(p_invite public.gwg_onboarding_invite, OUT check_id uuid, OUT invalidated_checks integer, OUT client_deactivated boolean)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_jetzt TIMESTAMP(3) := statement_timestamp() AT TIME ZONE 'UTC';
BEGIN
  INSERT INTO public.gwg_check (tenant_id, client_id, status, change_scope, created_at, updated_at)
  SELECT p_invite.tenant_id, p_invite.client_id, 'DRAFT', 'INITIAL',
         GREATEST(v_jetzt, max(pruefung.created_at) + INTERVAL '1 millisecond'), v_jetzt
    FROM public.gwg_check pruefung
   WHERE pruefung.tenant_id = p_invite.tenant_id AND pruefung.client_id = p_invite.client_id
  RETURNING id INTO check_id;
  UPDATE public.gwg_check pruefung
     SET status = 'EXPIRED', updated_at = v_jetzt
   WHERE pruefung.tenant_id = p_invite.tenant_id
     AND pruefung.client_id = p_invite.client_id
     AND pruefung.status IN ('DRAFT', 'IN_REVIEW', 'VERIFIED')
     AND pruefung.destroyed_at IS NULL
     AND pruefung.id <> check_id;
  GET DIAGNOSTICS invalidated_checks = ROW_COUNT;
  UPDATE public.client mandant
     SET allow_active = FALSE, updated_at = v_jetzt
   WHERE mandant.id = p_invite.client_id AND mandant.allow_active;
  client_deactivated := FOUND OR invalidated_checks > 0;
END;
$function$;
