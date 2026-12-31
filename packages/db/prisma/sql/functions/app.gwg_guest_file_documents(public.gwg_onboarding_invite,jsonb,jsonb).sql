CREATE OR REPLACE FUNCTION app.gwg_guest_file_documents(p_invite public.gwg_onboarding_invite, p_people jsonb, p_extra_documents jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_wurzel UUID := app.gwg_ensure_folder(p_invite, NULL, 'GwG');
  v_ordner UUID;
  v_dateien UUID[];
  v_name TEXT;
  v_zahl INTEGER;
BEGIN
  FOR v_name, v_dateien IN
    SELECT person ->> 'fullName',
           ARRAY(SELECT DISTINCT (person #>> ARRAY['identity', seite, 'documentId'])::uuid
                   FROM unnest(ARRAY['front', 'back']) seite)
      FROM jsonb_array_elements(p_people) WITH ORDINALITY e(person, folge)
     ORDER BY folge
  LOOP
    v_ordner := app.gwg_ensure_folder(p_invite, v_wurzel, v_name);
    UPDATE public.document dokument
       SET folder_id = v_ordner, updated_at = clock_timestamp() AT TIME ZONE 'UTC'
     WHERE dokument.id = ANY (v_dateien)
       AND dokument.tenant_id = p_invite.tenant_id
       AND dokument.client_id = p_invite.client_id
       AND dokument.classification = 'GWG_EVIDENCE'
       AND dokument.deleted_at IS NULL;
    GET DIAGNOSTICS v_zahl = ROW_COUNT;
    IF v_zahl <> cardinality(v_dateien) THEN PERFORM app.gwg_guest_conflict('IDENTITY'); END IF;
  END LOOP;

  v_dateien := ARRAY(SELECT (nachweis ->> 'documentId')::uuid
                       FROM jsonb_array_elements(p_extra_documents) nachweis);
  UPDATE public.document dokument
     SET folder_id = v_wurzel, updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE dokument.id = ANY (v_dateien)
     AND dokument.tenant_id = p_invite.tenant_id
     AND dokument.client_id = p_invite.client_id
     AND dokument.classification = 'GWG_EVIDENCE'
     AND dokument.deleted_at IS NULL;
  GET DIAGNOSTICS v_zahl = ROW_COUNT;
  IF v_zahl <> cardinality(v_dateien) THEN PERFORM app.gwg_guest_conflict('IDENTITY'); END IF;
END;
$function$;
