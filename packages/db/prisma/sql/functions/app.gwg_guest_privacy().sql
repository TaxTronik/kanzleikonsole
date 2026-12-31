CREATE OR REPLACE FUNCTION app.gwg_guest_privacy()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_open_invite();
  v_quelle JSONB;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  v_quelle := app.gwg_guest_privacy_source(v_einladung.tenant_id);
  RETURN v_quelle || jsonb_build_object('revision', app.gwg_guest_privacy_revision(v_quelle));
END;
$function$;
