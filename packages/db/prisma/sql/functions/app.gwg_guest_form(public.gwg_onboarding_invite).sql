CREATE OR REPLACE FUNCTION app.gwg_guest_form(p_invite public.gwg_onboarding_invite)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_mandant public.client;
  v_nachweise public.gwg_id_document[];
  v_selbst UUID;
BEGIN
  IF p_invite.gwg_check_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO STRICT v_mandant FROM public.client mandant WHERE mandant.id = p_invite.client_id;
  SELECT array_agg(nachweis ORDER BY nachweis.id) INTO v_nachweise
    FROM public.gwg_id_document nachweis
   WHERE nachweis.gwg_check_id = p_invite.gwg_check_id AND nachweis.superseded_at IS NULL;

  -- Den Ausweis eines natürlichen Mandanten ordnet die Kanzlei ihm selbst zu; im Formular steht
  -- er bei der einen Person, die wie er heißt. Bei mehreren bleibt es offen.
  IF v_mandant.kind = 'NATPERS' THEN
    SELECT CASE WHEN count(*) = 1 THEN min(person.id::text)::uuid END INTO v_selbst
      FROM public.gwg_beneficial_owner person
     WHERE person.gwg_check_id = p_invite.gwg_check_id
       AND app.gwg_same_person_name(v_mandant.name, person.full_name);
  END IF;

  RETURN jsonb_build_object(
    'checkId', p_invite.gwg_check_id,
    'noRegisterEntry', (SELECT pruefung.no_register_entry FROM public.gwg_check pruefung
                         WHERE pruefung.id = p_invite.gwg_check_id),
    -- In der Folge der Erfassung; gemeinsam angelegte tragen dieselbe Zeit.
    'owners', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', person.id,
               'fullName', person.full_name,
               'birthDate', person.birth_date,
               'birthPlace', person.birth_place,
               'nationality', person.nationality,
               'residence', person.residence,
               'ownershipPct', person.ownership_pct::text,
               'shareNote', substring(person.notes FROM '(?n)^Anteil:([^\n]*)$'),
               'isPep', person.is_pep,
               'identity', app.gwg_guest_identity(ARRAY(
                 SELECT nachweis FROM unnest(v_nachweise) nachweis
                  WHERE app.gwg_is_personal_identity(nachweis.type)
                    AND (nachweis.beneficial_owner_subject_id = person.id
                      OR nachweis.representative_subject_id IN (
                           SELECT vertretung.id FROM public.gwg_representative vertretung
                            WHERE vertretung.gwg_check_id = p_invite.gwg_check_id
                              AND vertretung.linked_beneficial_owner_id = person.id)
                      OR (person.id = v_selbst
                          AND nachweis.natural_client_subject_id = v_mandant.id)))))
               ORDER BY person.created_at, person.ctid)
        FROM public.gwg_beneficial_owner person
       WHERE person.gwg_check_id = p_invite.gwg_check_id), '[]'::jsonb),
    'representatives', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', vertretung.id,
               'fullName', vertretung.full_name,
               'linkedOwnerId', vertretung.linked_beneficial_owner_id,
               'identity', CASE WHEN vertretung.linked_beneficial_owner_id IS NULL
                 THEN app.gwg_guest_identity(ARRAY(
                   SELECT nachweis FROM unnest(v_nachweise) nachweis
                    WHERE app.gwg_is_personal_identity(nachweis.type)
                      AND nachweis.representative_subject_id = vertretung.id)) END)
               ORDER BY vertretung.position, vertretung.id)
        FROM public.gwg_representative vertretung
       WHERE vertretung.gwg_check_id = p_invite.gwg_check_id), '[]'::jsonb),
    'extraDocuments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'documentId', dokument.id, 'fileName', dokument.title, 'type', nachweis.type)
               ORDER BY nachweis.id)
        FROM unnest(v_nachweise) nachweis
        JOIN public.document dokument ON dokument.id = nachweis.document_id
       WHERE NOT app.gwg_is_personal_identity(nachweis.type)), '[]'::jsonb));
END;
$function$;
