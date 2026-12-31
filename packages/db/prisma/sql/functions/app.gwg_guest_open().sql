CREATE OR REPLACE FUNCTION app.gwg_guest_open()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_formular JSONB;
  v_problem TEXT;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  v_formular := app.gwg_guest_form(v_einladung);
  SELECT person #>> '{identity,problem}' INTO v_problem
    FROM jsonb_array_elements(
      (v_formular -> 'owners') || (v_formular -> 'representatives')) person
   WHERE person #>> '{identity,problem}' IS NOT NULL
   LIMIT 1;
  -- Welcher Ausweis gilt, legt die Kanzlei fest, nicht das Formular.
  IF v_problem IS NOT NULL THEN
    RETURN jsonb_build_object('inviteId', v_einladung.id, 'problem', v_problem);
  END IF;

  IF v_einladung.status = 'PENDING' THEN
    UPDATE public.gwg_onboarding_invite einladung
       SET status = 'STARTED', updated_at = clock_timestamp() AT TIME ZONE 'UTC'
     WHERE einladung.id = v_einladung.id;
  END IF;
  RETURN (
    SELECT jsonb_build_object(
             'inviteId', v_einladung.id,
             'inviteName', v_einladung.invite_name,
             'client', jsonb_build_object(
               'id', mandant.id, 'name', mandant.name, 'kind', mandant.kind,
               'street', mandant.street, 'postalCode', mandant.postal_code,
               'city', mandant.city, 'countryIso', mandant.country_iso),
             'uploadIds', (
               SELECT COALESCE(jsonb_agg(datei.document_id), '[]'::jsonb)
                 FROM app.gwg_guest_document_ids(v_einladung) datei WHERE datei.uploaded),
             'form', v_formular)
      FROM public.client mandant
     WHERE mandant.id = v_einladung.client_id);
END;
$function$;
