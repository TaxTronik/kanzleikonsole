CREATE OR REPLACE FUNCTION app.gwg_guest_submit(p_submission jsonb, p_ip inet, p_user_agent text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_open_invite();
  v_hinweisfehler TEXT;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN '{"result": "INVALID"}'; END IF;
  IF octet_length(p_submission::text) > 2097152 THEN
    RAISE EXCEPTION 'Einreichung ist zu groß' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM app.gwg_guest_lock_lifecycle(v_einladung);
  IF v_einladung.id <> (
    SELECT einladung.id FROM public.gwg_onboarding_invite einladung
     WHERE einladung.tenant_id = v_einladung.tenant_id
       AND einladung.client_id = v_einladung.client_id
     ORDER BY einladung.created_at DESC, einladung.id DESC
     LIMIT 1) THEN
    RETURN '{"result": "SUPERSEDED"}';
  END IF;
  SELECT * INTO v_einladung
    FROM public.gwg_onboarding_invite einladung
   WHERE einladung.id = v_einladung.id
     AND einladung.token_hash = app.current_gwg_token_hash()
     AND einladung.status IN ('PENDING', 'STARTED')
     AND einladung.expires_at > clock_timestamp() AT TIME ZONE 'UTC'
     FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"result": "INVALID"}'; END IF;
  IF NOT app.gwg_guest_binding_is_current(v_einladung) THEN
    PERFORM app.gwg_guest_cancel_stale(v_einladung.id);
    RETURN '{"result": "STALE"}';
  END IF;

  BEGIN
    v_hinweisfehler := app.gwg_guest_apply_submission(
      v_einladung, p_submission, p_ip, p_user_agent);
    -- Sonst liefe diese Prüfung erst beim Commit und sähe nur die Kanzlei, die der Aufrufer nennt.
    SET CONSTRAINTS public.gwg_document_set_consistency IMMEDIATE;
  EXCEPTION WHEN SQLSTATE 'GW001' THEN
    RETURN jsonb_build_object('result', 'CONFLICT', 'code', SQLERRM);
  END;
  RETURN jsonb_build_object('result', 'SUBMITTED', 'inviteId', v_einladung.id,
                            'notificationError', v_hinweisfehler);
END;
$function$;
