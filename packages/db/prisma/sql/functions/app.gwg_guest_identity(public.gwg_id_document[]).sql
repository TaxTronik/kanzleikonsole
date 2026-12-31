CREATE OR REPLACE FUNCTION app.gwg_guest_identity(p_rows public.gwg_id_document[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_anzahl INTEGER := COALESCE(cardinality(p_rows), 0);
  v_erste public.gwg_id_document;
  v_seiten RECORD;
BEGIN
  IF v_anzahl = 0 THEN RETURN jsonb_build_object('problem', NULL); END IF;
  IF (SELECT count(DISTINCT nachweis.document_set_id) FROM unnest(p_rows) nachweis) > 1 THEN
    RETURN jsonb_build_object('problem', 'MULTIPLE_SETS');
  ELSIF v_anzahl > 2 THEN
    RETURN jsonb_build_object('problem', 'TOO_MANY_FILES');
  END IF;
  SELECT * INTO v_erste FROM unnest(p_rows) nachweis ORDER BY nachweis.id LIMIT 1;
  SELECT * INTO v_seiten FROM app.gwg_identity_sides(p_rows);
  RETURN jsonb_build_object(
    'problem', NULL,
    'type', v_erste.type,
    'number', v_erste.number,
    'issuedBy', v_erste.issued_by,
    'issueDate', v_erste.issue_date,
    'expiryDate', v_erste.expiry_date
  ) || COALESCE((
    SELECT jsonb_object_agg(seite.name, jsonb_build_object(
             'documentId', dokument.id,
             'fileName', dokument.title,
             'viewports', nachweis.viewports,
             'versionId', CASE WHEN fassung.scan_status = 'CLEAN'
                                AND fassung.scan_completed_at IS NOT NULL
                                AND COALESCE(fassung.storage_version_id, '') <> ''
                               THEN fassung.id END))
      FROM (VALUES ('front', v_seiten.front_id), ('back', v_seiten.back_id)) seite(name, id)
      JOIN unnest(p_rows) nachweis ON nachweis.id = seite.id
      JOIN public.document dokument ON dokument.id = nachweis.document_id
      LEFT JOIN LATERAL (
        SELECT * FROM public.document_version version
         WHERE version.document_id = dokument.id
         ORDER BY version.version_no DESC
         LIMIT 1
      ) fassung ON TRUE), '{}'::jsonb);
END;
$function$;
