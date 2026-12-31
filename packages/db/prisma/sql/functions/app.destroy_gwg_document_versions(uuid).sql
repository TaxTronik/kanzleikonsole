CREATE OR REPLACE FUNCTION app.destroy_gwg_document_versions(p_document_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  versionen UUID[];
  deleted_count INTEGER;
BEGIN
  PERFORM app.assert_gwg_document_destruction_due(p_document_id);
  PERFORM set_config('app.gwg_destroy_document_id', p_document_id::TEXT, TRUE);
  versionen := ARRAY(
    SELECT v.id FROM public.document_version v WHERE v.document_id = p_document_id
  );
  -- Jeder Fremdschlüssel ohne Kaskade auf document_version steht hier; sonst scheiterte der
  -- Abschluss, nachdem die Aktion die Dateien gelöscht hat. Historie behält ihre Zeile.
  UPDATE public.vdb_record SET evidence_version_id = NULL
   WHERE evidence_version_id = ANY (versionen);
  UPDATE public.client_assistance_case SET source_document_version_id = NULL
   WHERE source_document_version_id = ANY (versionen);
  UPDATE public.client_assistance_case SET external_document_version_id = NULL
   WHERE external_document_version_id = ANY (versionen);
  UPDATE public.client_assistance_revision SET source_version_id = NULL
   WHERE source_version_id = ANY (versionen);
  UPDATE public.client_assistance_revision SET external_version_id = NULL
   WHERE external_version_id = ANY (versionen);
  -- Beschreiben nur die vernichtete Datei.
  DELETE FROM public.client_assistance_output WHERE document_version_id = ANY (versionen);
  DELETE FROM public.form_submission_revision_file WHERE document_version_id = ANY (versionen);
  -- Freigegebene Verweise des Tax-CMS und von fibu (TCMS-NACHWEIS-001, FIBU-NACHWEIS-001). Offen
  -- ist keiner: Die Prüfung oben weist ihn ab, und ein in fibu gebundenes Dokument wird kein
  -- GwG-Beleg (app.guard_fibu_referenced_document_scope).
  DELETE FROM public.tcms_document_reference
   WHERE document_id = p_document_id AND released_at IS NOT NULL;
  -- Mit der freigegebenen Bindung geht der Stand ihrer Abholung, der auf sie verweist. fibu hat
  -- die Abholung dann selbst abgeschlossen und bietet die Datei nicht wieder an.
  DELETE FROM public.fibu_abholung abholung
   USING public.fibu_document_reference bindung
   WHERE abholung.document_reference_id = bindung.id
     AND bindung.document_id = p_document_id AND bindung.released_at IS NOT NULL;
  DELETE FROM public.fibu_document_reference
   WHERE document_id = p_document_id AND released_at IS NOT NULL;
  DELETE FROM public."document_version" WHERE "document_id" = p_document_id;
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  UPDATE public."gwg_id_document" SET "document_id" = NULL
   WHERE "document_id" = p_document_id;
  UPDATE public."document"
     SET "title" = 'VERNICHTET',
         "mime_type" = 'application/x-destroyed',
         "deleted_at" = CURRENT_TIMESTAMP,
         "deleted_by_staff" = CASE
           WHEN app.current_actor_type() = 'STAFF' THEN app.current_actor_id()
           ELSE NULL
         END,
         "delete_reason" = 'GwG-Pflichtvernichtung nach Ablauf der Aufbewahrungsfrist',
         "gwg_destroyed_at" = CURRENT_TIMESTAMP,
         "gwg_destruction_error" = NULL,
         "shared_with_client_at" = NULL,
         "shared_by_staff" = NULL,
         "updated_at" = CURRENT_TIMESTAMP
   WHERE "id" = p_document_id;
  PERFORM set_config('app.gwg_destroy_document_id', '', TRUE);
  RETURN deleted_count;
END;
$function$;
