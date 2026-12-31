CREATE OR REPLACE FUNCTION app.gwg_guest_open_invite()
 RETURNS public.gwg_onboarding_invite
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite;
  v_jetzt TIMESTAMP := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  SELECT * INTO v_einladung
    FROM public.gwg_onboarding_invite einladung
   WHERE einladung.token_hash = app.current_gwg_token_hash()
     AND einladung.status IN ('PENDING', 'STARTED')
   LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM app.guest_context(v_einladung.tenant_id);

  IF v_einladung.expires_at <= v_jetzt THEN
    -- Nur solange sie noch offen ist: Eine parallele Einreichung bleibt eine Einreichung.
    UPDATE public.gwg_onboarding_invite einladung
       SET status = 'EXPIRED', updated_at = v_jetzt
     WHERE einladung.id = v_einladung.id
       AND einladung.status IN ('PENDING', 'STARTED')
       AND einladung.expires_at <= v_jetzt;
    RETURN NULL;
  END IF;
  RETURN v_einladung;
END;
$function$;
