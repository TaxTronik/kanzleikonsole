CREATE OR REPLACE FUNCTION app.gwg_guest_locked_invite()
 RETURNS public.gwg_onboarding_invite
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_open_invite();
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  PERFORM app.gwg_guest_lock_lifecycle(v_einladung);
  SELECT * INTO v_einladung
    FROM public.gwg_onboarding_invite einladung
   WHERE einladung.id = v_einladung.id
     AND einladung.token_hash = app.current_gwg_token_hash()
     AND einladung.status IN ('PENDING', 'STARTED')
     AND einladung.expires_at > clock_timestamp() AT TIME ZONE 'UTC'
     FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF NOT app.gwg_guest_binding_is_current(v_einladung) THEN
    PERFORM app.gwg_guest_cancel_stale(v_einladung.id);
    RETURN NULL;
  END IF;
  RETURN v_einladung;
END;
$function$;
