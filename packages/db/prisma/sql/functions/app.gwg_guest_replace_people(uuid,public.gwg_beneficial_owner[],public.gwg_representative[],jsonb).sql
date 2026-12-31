CREATE OR REPLACE FUNCTION app.gwg_guest_replace_people(p_check_id uuid, p_owners public.gwg_beneficial_owner[], p_representatives public.gwg_representative[], p_submission jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_berechtigte JSONB;
  v_vertretungen JSONB;
BEGIN
  DELETE FROM public.gwg_representative vertretung WHERE vertretung.gwg_check_id = p_check_id;
  DELETE FROM public.gwg_beneficial_owner person WHERE person.gwg_check_id = p_check_id;

  SELECT jsonb_agg(eintrag || jsonb_build_object('id', COALESCE(alt.id, gen_random_uuid()))
                   ORDER BY folge)
    INTO v_berechtigte
    FROM jsonb_array_elements(p_submission -> 'owners') WITH ORDINALITY e(eintrag, folge)
    LEFT JOIN unnest(p_owners) alt ON alt.id::text = eintrag ->> 'localId';
  SELECT COALESCE(jsonb_agg(
           eintrag || jsonb_build_object(
             'id', COALESCE(alt.id, gen_random_uuid()),
             'ownerId', (SELECT person -> 'id' FROM jsonb_array_elements(v_berechtigte) person
                          WHERE person ->> 'localId' = eintrag ->> 'linkedOwnerLocalId'))
           ORDER BY folge), '[]'::jsonb)
    INTO v_vertretungen
    FROM jsonb_array_elements(p_submission -> 'representatives') WITH ORDINALITY e(eintrag, folge)
    LEFT JOIN unnest(p_representatives) alt ON alt.id::text = eintrag ->> 'localId';

  INSERT INTO public.gwg_beneficial_owner (
    id, gwg_check_id, full_name, birth_date, birth_place, nationality, residence, ownership_pct,
    is_pep, notes, person_anchor_id, identity_assisted_fields)
  SELECT person.id, p_check_id, person."fullName", person."birthDate", person."birthPlace",
         person.nationality, person.residence, person."ownershipPct", person."isPep",
         -- Nur die Anteilsangabe ist neu; andere Zeilen sind Vermerke der Kanzlei.
         NULLIF(concat_ws(E'\n',
           NULLIF(btrim((SELECT string_agg(zeile, E'\n' ORDER BY nummer)
                           FROM string_to_table(alt.notes, E'\n') WITH ORDINALITY t(zeile, nummer)
                          WHERE zeile !~ '^Anteil:'), E' \t\r\n'), ''),
           person."shareNote"), ''),
         COALESCE(alt.person_anchor_id, (
           SELECT frueher.person_anchor_id
             FROM jsonb_to_recordset(v_vertretungen) AS rolle("localId" text, "ownerId" uuid)
             JOIN unnest(p_representatives) frueher ON frueher.id::text = rolle."localId"
            WHERE rolle."ownerId" = person.id)),
         person."identityAssistedFields"
    FROM jsonb_array_elements(v_berechtigte) WITH ORDINALITY eintrag(wert, folge)
   CROSS JOIN LATERAL jsonb_to_record(eintrag.wert) AS person(
           id uuid, "fullName" text, "birthDate" date, "birthPlace" text, nationality text,
           residence text, "ownershipPct" numeric, "shareNote" text, "isPep" boolean,
           "identityAssistedFields" text[])
    LEFT JOIN unnest(p_owners) alt ON alt.id = person.id
   ORDER BY eintrag.folge;

  -- GWG-REPRESENTATIVE-AUTHORITY-001: Bei der Doppelrolle stammen alle Angaben vom verknüpften
  -- Berechtigten. Sonst bleibt, was die Kanzlei zu dieser Person erfasst hat; das Formular fragt
  -- es nicht ab.
  INSERT INTO public.gwg_representative (
    id, gwg_check_id, position, full_name, birth_date, birth_place, residence, nationality, is_pep,
    linked_beneficial_owner_id, person_anchor_id, identity_assisted_fields)
  SELECT person.id, p_check_id, eintrag.folge - 1,
         COALESCE(berechtigt.full_name, person."fullName"),
         CASE WHEN berechtigt.id IS NULL THEN alt.birth_date ELSE berechtigt.birth_date END,
         CASE WHEN berechtigt.id IS NULL THEN alt.birth_place ELSE berechtigt.birth_place END,
         CASE WHEN berechtigt.id IS NULL THEN alt.residence ELSE berechtigt.residence END,
         CASE WHEN berechtigt.id IS NULL THEN alt.nationality ELSE berechtigt.nationality END,
         CASE WHEN berechtigt.id IS NULL THEN alt.is_pep ELSE berechtigt.is_pep END,
         berechtigt.id,
         (SELECT frueher.person_anchor_id FROM unnest(p_representatives) frueher
           WHERE frueher.id = person.id),
         CASE WHEN berechtigt.id IS NULL THEN person."identityAssistedFields" ELSE '{}' END
    FROM jsonb_array_elements(v_vertretungen) WITH ORDINALITY eintrag(wert, folge)
   CROSS JOIN LATERAL jsonb_to_record(eintrag.wert) AS person(
           id uuid, "fullName" text, "ownerId" uuid, "identityAssistedFields" text[])
    LEFT JOIN public.gwg_beneficial_owner berechtigt ON berechtigt.id = person."ownerId"
    LEFT JOIN unnest(p_representatives) alt
           ON alt.id = person.id AND app.gwg_same_person_name(alt.full_name, person."fullName");

  UPDATE public.gwg_check pruefung
     SET representative_names = ARRAY(
           SELECT vertretung.full_name FROM public.gwg_representative vertretung
            WHERE vertretung.gwg_check_id = p_check_id
            ORDER BY vertretung.position),
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE pruefung.id = p_check_id;

  -- Eine verknüpfte Doppelrolle ist eine Person mit einem gemeinsamen Ausweis.
  RETURN (
    SELECT jsonb_agg(person ORDER BY person -> 'vertretung', folge)
      FROM (
        SELECT folge, jsonb_build_object(
                 'localId', eintrag -> 'localId', 'fullName', eintrag -> 'fullName',
                 'ownerId', eintrag -> 'id', 'representativeId', rolle.wert -> 'id',
                 'localIds', jsonb_build_array(eintrag -> 'localId')
                   || CASE WHEN rolle.wert IS NULL THEN '[]'
                           ELSE jsonb_build_array(rolle.wert -> 'localId') END,
                 'identity', eintrag -> 'identity', 'vertretung', FALSE) AS person
          FROM jsonb_array_elements(v_berechtigte) WITH ORDINALITY e(eintrag, folge)
          LEFT JOIN jsonb_array_elements(v_vertretungen) rolle(wert)
                 ON rolle.wert -> 'ownerId' = eintrag -> 'id'
        UNION ALL
        SELECT folge, jsonb_build_object(
                 'localId', eintrag -> 'localId', 'fullName', eintrag -> 'fullName',
                 'ownerId', NULL, 'representativeId', eintrag -> 'id',
                 'localIds', jsonb_build_array(eintrag -> 'localId'),
                 'identity', eintrag -> 'identity', 'vertretung', TRUE)
          FROM jsonb_array_elements(v_vertretungen) WITH ORDINALITY e(eintrag, folge)
         WHERE eintrag ->> 'linkedOwnerLocalId' IS NULL
      ) personen);
END;
$function$;
