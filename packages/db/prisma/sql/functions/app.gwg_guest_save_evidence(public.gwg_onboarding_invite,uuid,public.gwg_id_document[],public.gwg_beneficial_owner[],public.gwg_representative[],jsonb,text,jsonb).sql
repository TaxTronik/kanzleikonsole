CREATE OR REPLACE FUNCTION app.gwg_guest_save_evidence(p_invite public.gwg_onboarding_invite, p_check_id uuid, p_documents public.gwg_id_document[], p_owners public.gwg_beneficial_owner[], p_representatives public.gwg_representative[], p_people jsonb, p_previous_client_name text, p_submission jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_mandant public.client;
  v_aktuell public.gwg_id_document[];
  v_frueher public.gwg_id_document[];
  v_zuordnung JSONB;
  v_unveraendert UUID[];
  v_selbst TEXT;
  v_name TEXT;
  v_person JSONB;
  v_eingereicht UUID[];
  v_satz UUID;
  v_abgeloest INTEGER := 0;
BEGIN
  SELECT * INTO STRICT v_mandant FROM public.client mandant WHERE mandant.id = p_invite.client_id;
  SELECT array_agg(nachweis) INTO v_aktuell
    FROM unnest(p_documents) nachweis WHERE nachweis.superseded_at IS NULL;

  -- Der natürliche Mandant ist die eine Person, die wie er heißt, sonst die mit seinem
  -- bisherigen Namen.
  IF v_mandant.kind = 'NATPERS' THEN
    FOREACH v_name IN ARRAY ARRAY[v_mandant.name, p_previous_client_name] LOOP
      SELECT CASE WHEN count(*) = 1 THEN min(person ->> 'localId') END INTO v_selbst
        FROM jsonb_array_elements(p_people) person
       WHERE app.gwg_same_person_name(v_name, person ->> 'fullName');
      EXIT WHEN v_selbst IS NOT NULL;
    END LOOP;
  END IF;
  SELECT COALESCE(jsonb_object_agg(frueher.document_row_id, frueher.local_id), '{}'::jsonb)
    INTO v_zuordnung
    FROM app.gwg_guest_previous_identities(
      p_documents, p_owners, p_representatives, p_people, v_selbst) frueher;

  -- Unter derselben Kennung mit denselben Angaben weiter erfasst: Dann gilt eine Bestätigung an
  -- einem abgelösten Ausweis weiter. Verglichen wie in personIdentityChanged.
  SELECT array_agg(neu.id) INTO v_unveraendert
    FROM (
      SELECT id, full_name, birth_date, birth_place, residence, nationality
        FROM public.gwg_beneficial_owner WHERE gwg_check_id = p_check_id
      UNION ALL
      SELECT id, full_name, birth_date, birth_place, residence, nationality
        FROM public.gwg_representative WHERE gwg_check_id = p_check_id
    ) neu
    JOIN (
      SELECT id, full_name, birth_date, birth_place, residence, nationality FROM unnest(p_owners)
      UNION ALL
      SELECT id, full_name, birth_date, birth_place, residence, nationality
        FROM unnest(p_representatives)
    ) alt ON alt.id = neu.id
   WHERE app.gwg_person_name(alt.full_name) = app.gwg_person_name(neu.full_name)
     AND alt.birth_date IS NOT DISTINCT FROM neu.birth_date
     AND COALESCE(alt.birth_place, '') = COALESCE(neu.birth_place, '')
     AND COALESCE(alt.residence, '') = COALESCE(neu.residence, '')
     AND COALESCE(alt.nationality, '') = COALESCE(neu.nationality, '');

  v_eingereicht := ARRAY(
    SELECT (person #>> ARRAY['identity', seite, 'documentId'])::uuid
      FROM jsonb_array_elements(p_people) person, unnest(ARRAY['front', 'back']) seite);
  FOR v_person IN SELECT person FROM jsonb_array_elements(p_people) WITH ORDINALITY e(person, folge)
                   ORDER BY folge
  LOOP
    SELECT array_agg(nachweis ORDER BY nachweis.id) INTO v_frueher
      FROM unnest(p_documents) nachweis
     WHERE v_zuordnung ->> nachweis.id::text = v_person ->> 'localId';
    v_satz := app.gwg_guest_save_identity(
      p_invite, p_check_id, v_aktuell, v_person,
      (SELECT nachweis.natural_client_subject_id
         FROM unnest(v_frueher) WITH ORDINALITY nachweis
        WHERE nachweis.document_id = ANY (v_eingereicht)
        ORDER BY nachweis.ordinality LIMIT 1),
      p_submission -> 'pageCounts');
    v_abgeloest := v_abgeloest + app.gwg_guest_keep_previous(
      p_invite,
      ARRAY(SELECT nachweis FROM unnest(v_frueher) nachweis
             WHERE nachweis.superseded_at IS NOT NULL
                OR (nachweis.document_set_id <> v_satz
                    AND NOT COALESCE(nachweis.document_id = ANY (v_eingereicht), FALSE))),
      v_person, v_satz, v_unveraendert);
  END LOOP;

  -- Ausweise neu angelegter Personen verlieren ihre Bestätigung mit der gelöschten Zeile, der des
  -- natürlichen Mandanten nicht. Ein abgelöster behält sie, solange der Mandant noch so heißt.
  UPDATE public.gwg_id_document nachweis
     SET identity_assignment_confirmed_at = NULL,
         identity_assignment_confirmed_by = NULL,
         verified_at = NULL
   WHERE nachweis.gwg_check_id = p_check_id
     AND nachweis.natural_client_subject_id IS NOT NULL
     AND num_nonnulls(nachweis.verified_at, nachweis.identity_assignment_confirmed_at,
                      nachweis.identity_assignment_confirmed_by) > 0
     AND (nachweis.superseded_at IS NULL
          OR NOT app.gwg_same_person_name(nachweis.owner_name, v_mandant.name));

  INSERT INTO public.gwg_id_document AS nachweis (
    gwg_check_id, type, owner_name, document_id, notes)
  SELECT p_check_id, (eintrag ->> 'type')::public.gwg_id_document_type, v_mandant.name,
         (eintrag ->> 'documentId')::uuid,
         'Rechtsträger-/Zusatznachweis (durch Mandant hochgeladen)'
    FROM jsonb_array_elements(p_submission -> 'extraDocuments') WITH ORDINALITY e(eintrag, folge)
   ORDER BY folge
  ON CONFLICT (gwg_check_id, document_id) DO UPDATE
    SET type = EXCLUDED.type, owner_name = EXCLUDED.owner_name;
  RETURN v_abgeloest;
END;
$function$;
