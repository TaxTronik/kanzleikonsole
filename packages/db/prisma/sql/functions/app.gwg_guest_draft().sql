CREATE OR REPLACE FUNCTION app.gwg_guest_draft()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_open_invite();
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  RETURN (
    SELECT jsonb_build_object(
             'revision', entwurf.revision,
             'updatedAt', app.snapshot_instant(entwurf.updated_at),
             'payload', entwurf.payload)
      FROM public.gwg_onboarding_draft entwurf
     WHERE entwurf.invite_id = v_einladung.id);
END;
$function$;
