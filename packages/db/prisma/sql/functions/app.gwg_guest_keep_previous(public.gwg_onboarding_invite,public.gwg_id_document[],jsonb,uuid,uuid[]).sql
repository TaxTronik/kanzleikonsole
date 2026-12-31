CREATE OR REPLACE FUNCTION app.gwg_guest_keep_previous(p_invite public.gwg_onboarding_invite, p_previous public.gwg_id_document[], p_person jsonb, p_document_set_id uuid, p_unchanged uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_berechtigt UUID := (p_person ->> 'ownerId')::uuid;
  v_vertretung UUID := (p_person ->> 'representativeId')::uuid;
  v_jetzt TIMESTAMPTZ := date_trunc('milliseconds', clock_timestamp());
  v_abgeloest TEXT[];
BEGIN
  UPDATE public.gwg_id_document nachweis
     SET superseded_at = COALESCE(alt.superseded_at, v_jetzt),
         superseded_by_document_set_id = CASE
           WHEN alt.superseded_at IS NULL THEN p_document_set_id
           ELSE alt.superseded_by_document_set_id END,
         beneficial_owner_subject_id = CASE WHEN ziel.person_id = v_berechtigt THEN v_berechtigt END,
         representative_subject_id = CASE WHEN ziel.person_id = v_vertretung THEN v_vertretung END,
         identity_assignment_confirmed_at =
           CASE WHEN ziel.bestaetigt THEN alt.identity_assignment_confirmed_at END,
         identity_assignment_confirmed_by =
           CASE WHEN ziel.bestaetigt THEN alt.identity_assignment_confirmed_by END,
         verified_at = CASE WHEN ziel.bestaetigt THEN alt.verified_at END
    FROM unnest(p_previous) alt
   CROSS JOIN LATERAL (
     SELECT COALESCE(alt.representative_subject_id, alt.beneficial_owner_subject_id)
   ) bisher(person_id)
   CROSS JOIN LATERAL (
     -- Der natürliche Mandant wird nicht neu angelegt; ihm bleibt sein Ausweis, wie er war.
     SELECT CASE WHEN alt.natural_client_subject_id IS NOT NULL THEN NULL
                 WHEN bisher.person_id IN (v_berechtigt, v_vertretung) THEN bisher.person_id
                 ELSE COALESCE(v_vertretung, v_berechtigt) END,
            alt.natural_client_subject_id IS NOT NULL
              OR COALESCE(bisher.person_id IN (v_berechtigt, v_vertretung)
                          AND bisher.person_id = ANY (p_unchanged), FALSE)
   ) ziel(person_id, bestaetigt)
   WHERE nachweis.id = alt.id;

  SELECT array_agg(alt.id::text) INTO v_abgeloest
    FROM unnest(p_previous) alt WHERE alt.superseded_at IS NULL;
  UPDATE public.notification hinweis
     SET read_at = v_jetzt AT TIME ZONE 'UTC'
   WHERE hinweis.tenant_id = p_invite.tenant_id
     AND hinweis.read_at IS NULL
     AND hinweis.resource_type = 'gwg_id_document'
     AND hinweis.resource_id = ANY (v_abgeloest);
  RETURN COALESCE(cardinality(v_abgeloest), 0);
END;
$function$;
