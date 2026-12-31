CREATE OR REPLACE FUNCTION app.gwg_invite_check_revision(p_check_id uuid, p_version text DEFAULT 'v3'::text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_check public.gwg_check;
  v_stand JSONB;
BEGIN
  IF p_version IS NULL OR p_version NOT IN ('v2', 'v3') THEN
    RAISE EXCEPTION 'Unbekannte Fassung des Einladungsstands'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO v_check FROM public.gwg_check pruefung WHERE pruefung.id = p_check_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  v_stand := jsonb_build_object(
    'id', v_check.id,
    'tenantId', v_check.tenant_id,
    'clientId', v_check.client_id,
    'client', app.gwg_client_snapshot(v_check.client_id),
    'status', v_check.status,
    'changeScope', v_check.change_scope,
    'predecessorCheckId', v_check.predecessor_check_id,
    'riskLevel', v_check.risk_level,
    'riskScore', v_check.risk_score,
    'riskAnswers', v_check.risk_answers,
    'riskBreakdown', v_check.risk_breakdown,
    'notes', v_check.notes,
    'legalForm', v_check.legal_form,
    'registerNumber', v_check.register_number,
    'registerAuthority', v_check.register_authority,
    'noRegisterEntry', v_check.no_register_entry,
    'representativeNames', v_check.representative_names,
    'ownershipStructureNotes', v_check.ownership_structure_notes,
    'reviewSubmittedAt', app.snapshot_instant(v_check.review_submitted_at),
    'reviewSubmittedBy', v_check.review_submitted_by,
    'representatives', COALESCE((
      SELECT jsonb_agg(
               jsonb_build_object(
                 'id', vertretung.id,
                 'fullName', vertretung.full_name,
                 'position', vertretung.position,
                 'linkedBeneficialOwnerId', vertretung.linked_beneficial_owner_id)
               || CASE WHEN p_version = 'v3' THEN jsonb_build_object(
                 'birthDate', to_char(vertretung.birth_date, 'YYYY-MM-DD'),
                 'birthPlace', vertretung.birth_place,
                 'residence', vertretung.residence,
                 'nationality', vertretung.nationality,
                 'isPep', vertretung.is_pep) ELSE '{}'::jsonb END
               ORDER BY vertretung.position, vertretung.id)
        FROM public.gwg_representative vertretung
       WHERE vertretung.gwg_check_id = v_check.id), '[]'::jsonb),
    'beneficialOwners', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', person.id,
               'fullName', person.full_name,
               'birthDate', to_char(person.birth_date, 'YYYY-MM-DD'),
               'birthPlace', person.birth_place,
               'residence', person.residence,
               'nationality', person.nationality,
               'ownershipPct', trim_scale(person.ownership_pct)::text,
               'isPep', person.is_pep,
               'notes', person.notes) ORDER BY person.id)
        FROM public.gwg_beneficial_owner person
       WHERE person.gwg_check_id = v_check.id), '[]'::jsonb),
    'idDocuments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', nachweis.id,
               'documentSetId', nachweis.document_set_id,
               'documentId', nachweis.document_id,
               'type', nachweis.type,
               'ownerName', nachweis.owner_name,
               'number', nachweis.number,
               'issuedBy', nachweis.issued_by,
               'issueDate', to_char(nachweis.issue_date, 'YYYY-MM-DD'),
               'expiryDate', to_char(nachweis.expiry_date, 'YYYY-MM-DD'),
               'verifiedAt', app.snapshot_instant(nachweis.verified_at AT TIME ZONE 'UTC'),
               'naturalClientSubjectId', nachweis.natural_client_subject_id,
               'beneficialOwnerSubjectId', nachweis.beneficial_owner_subject_id,
               'representativeSubjectId', nachweis.representative_subject_id,
               'identityAssignmentConfirmedAt',
                 app.snapshot_instant(nachweis.identity_assignment_confirmed_at),
               'identityAssignmentConfirmedBy', nachweis.identity_assignment_confirmed_by,
               'notes', nachweis.notes,
               'viewports', nachweis.viewports,
               'evidence', beleg.stand) ORDER BY nachweis.id)
        FROM public.gwg_id_document nachweis
        LEFT JOIN LATERAL (
          SELECT jsonb_build_object(
                   'id', dokument.id,
                   'clientId', dokument.client_id,
                   'classification', dokument.classification,
                   'deletedAt', app.snapshot_instant(dokument.deleted_at),
                   'gwgDestructionRequestedAt',
                     app.snapshot_instant(dokument.gwg_destruction_requested_at),
                   'gwgDestroyedAt', app.snapshot_instant(dokument.gwg_destroyed_at),
                   'versions', COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                              'id', fassung.id,
                              'versionNo', fassung.version_no,
                              'sha256', encode(fassung.sha256, 'hex'),
                              'sizeBytes', fassung.size_bytes::text))
                       FROM (SELECT * FROM public.document_version version
                              WHERE version.document_id = dokument.id
                              ORDER BY version.version_no DESC
                              LIMIT 1) fassung), '[]'::jsonb)) AS stand
            FROM public.document dokument
           WHERE dokument.id = nachweis.document_id
        ) beleg ON TRUE
       WHERE nachweis.gwg_check_id = v_check.id), '[]'::jsonb));
  IF p_version = 'v3' THEN
    v_stand := v_stand || jsonb_build_object('supersededIdDocuments', COALESCE((
      SELECT jsonb_agg(nachweis.id ORDER BY nachweis.id)
        FROM public.gwg_id_document nachweis
       WHERE nachweis.gwg_check_id = v_check.id
         AND nachweis.superseded_at IS NOT NULL), '[]'::jsonb));
  END IF;
  RETURN encode(sha256(convert_to(
    'check:' || p_version || ':' || app.snapshot_json(v_stand), 'UTF8')), 'hex');
END;
$function$;
