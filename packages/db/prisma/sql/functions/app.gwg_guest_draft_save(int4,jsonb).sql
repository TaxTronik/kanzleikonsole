CREATE OR REPLACE FUNCTION app.gwg_guest_draft_save(p_expected integer, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_zeit TIMESTAMPTZ := date_trunc('milliseconds', clock_timestamp());
  v_entwurf public.gwg_onboarding_draft;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  IF p_expected = 0 THEN
    INSERT INTO public.gwg_onboarding_draft AS entwurf
           (invite_id, tenant_id, payload, revision, updated_at)
    VALUES (v_einladung.id, v_einladung.tenant_id, p_payload, 1, v_zeit)
    ON CONFLICT (invite_id) DO NOTHING
    RETURNING * INTO v_entwurf;
  ELSE
    UPDATE public.gwg_onboarding_draft entwurf
       SET payload = p_payload, revision = entwurf.revision + 1, updated_at = v_zeit
     WHERE entwurf.invite_id = v_einladung.id AND entwurf.revision = p_expected
    RETURNING * INTO v_entwurf;
  END IF;
  IF v_entwurf.invite_id IS NOT NULL THEN
    RETURN jsonb_build_object('saved', TRUE, 'revision', v_entwurf.revision,
                              'updatedAt', app.snapshot_instant(v_entwurf.updated_at));
  END IF;
  SELECT * INTO v_entwurf FROM public.gwg_onboarding_draft entwurf
   WHERE entwurf.invite_id = v_einladung.id;
  RETURN jsonb_build_object('saved', FALSE, 'revision', COALESCE(v_entwurf.revision, 0),
                            'updatedAt', app.snapshot_instant(v_entwurf.updated_at),
                            'payload', v_entwurf.payload);
END;
$function$;
