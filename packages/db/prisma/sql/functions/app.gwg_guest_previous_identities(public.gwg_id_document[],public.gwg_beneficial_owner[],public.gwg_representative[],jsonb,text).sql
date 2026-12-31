CREATE OR REPLACE FUNCTION app.gwg_guest_previous_identities(p_documents public.gwg_id_document[], p_owners public.gwg_beneficial_owner[], p_representatives public.gwg_representative[], p_people jsonb, p_natural_local_id text)
 RETURNS TABLE(document_row_id uuid, local_id text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  WITH person AS (
    SELECT wert ->> 'localId' AS local_id, wert ->> 'fullName' AS name, folge,
           ARRAY(SELECT jsonb_array_elements_text(wert -> 'localIds')) AS kennungen
      FROM jsonb_array_elements(p_people) WITH ORDINALITY e(wert, folge)
  ), frueher AS (
    SELECT alt.id, alt.full_name AS name FROM unnest(p_owners) alt
    UNION ALL
    SELECT alt.id, alt.full_name FROM unnest(p_representatives) alt
  ), ausweis AS (
    SELECT nachweis.id, nachweis.natural_client_subject_id,
           COALESCE(nachweis.representative_subject_id, nachweis.beneficial_owner_subject_id)
             AS person_id
      FROM unnest(p_documents) nachweis
     WHERE app.gwg_is_personal_identity(nachweis.type)
  )
  SELECT DISTINCT ON (ausweis.id) ausweis.id, person.local_id
    FROM ausweis
    LEFT JOIN frueher ON frueher.id = ausweis.person_id
    JOIN person ON CASE
      WHEN ausweis.natural_client_subject_id IS NOT NULL THEN person.local_id = p_natural_local_id
      ELSE app.gwg_same_person_name(frueher.name, person.name)
        AND (frueher.id::text = ANY (person.kennungen) OR EXISTS (
          SELECT 1 FROM unnest(p_representatives) rolle
           WHERE rolle.linked_beneficial_owner_id IS NOT NULL
             AND frueher.id IN (rolle.id, rolle.linked_beneficial_owner_id)
             AND (rolle.id::text = ANY (person.kennungen)
               OR rolle.linked_beneficial_owner_id::text = ANY (person.kennungen))))
    END
   ORDER BY ausweis.id, (frueher.id::text = ANY (person.kennungen)) DESC NULLS LAST, person.folge
$function$;
