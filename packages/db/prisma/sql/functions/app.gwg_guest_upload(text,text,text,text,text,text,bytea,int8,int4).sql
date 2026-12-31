CREATE OR REPLACE FUNCTION app.gwg_guest_upload(p_file_name text, p_mime_type text, p_reported_mime_type text, p_kind text, p_person_name text, p_storage_key text, p_sha256 bytea, p_size_bytes bigint, p_pdf_page_count integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_jetzt TIMESTAMP := clock_timestamp() AT TIME ZONE 'UTC';
  v_ordner UUID;
  v_dokument UUID;
  v_fassung UUID;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  IF COALESCE(length(p_file_name) NOT BETWEEN 1 AND 255
       OR length(p_mime_type) NOT BETWEEN 1 AND 100
       OR length(p_reported_mime_type) NOT BETWEEN 1 AND 100
       OR p_kind NOT IN ('ID_DOCUMENT', 'EXTRA')
       OR p_storage_key !~ ('^tenants/' || v_einladung.tenant_id::text
            || '/gwg/\d{4}/\d{2}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.bin$')
       OR octet_length(p_sha256) <> 32
       OR p_size_bytes NOT BETWEEN 1 AND 26214400, TRUE)
     OR length(p_person_name) > 200
     OR p_pdf_page_count < 1
     OR EXISTS (SELECT 1 FROM public.document_version fassung
                 WHERE fassung.storage_bucket = 'gwg' AND fassung.storage_key = p_storage_key)
     OR EXISTS (SELECT 1 FROM public.storage_orphan absicht
                 WHERE absicht.storage_bucket = 'gwg' AND absicht.storage_key = p_storage_key) THEN
    RAISE EXCEPTION 'Upload der GwG-Selbstauskunft ist nicht zulässig'
      USING ERRCODE = 'check_violation';
  END IF;

  v_ordner := app.gwg_ensure_folder(v_einladung, NULL, 'GwG');
  IF app.gwg_person_name(p_person_name) <> '' THEN
    v_ordner := app.gwg_ensure_folder(v_einladung, v_ordner, p_person_name);
  END IF;
  INSERT INTO public.document (
    tenant_id, client_id, title, classification, mime_type, folder_id,
    gwg_onboarding_invite_id, updated_at)
  VALUES (
    v_einladung.tenant_id, v_einladung.client_id, p_file_name, 'GWG_EVIDENCE', p_mime_type,
    v_ordner, v_einladung.id, v_jetzt)
  RETURNING id INTO v_dokument;
  INSERT INTO public.document_version (
    document_id, version_no, storage_bucket, storage_key, sha256, size_bytes, immutable,
    scan_status, mime_type, pdf_page_count, created_by_id)
  VALUES (
    v_dokument, 1, 'gwg', p_storage_key, p_sha256, p_size_bytes, FALSE,
    'PENDING', p_mime_type, p_pdf_page_count, v_einladung.created_by_staff)
  RETURNING id INTO v_fassung;

  PERFORM app.audit_append_guest(
    CASE p_kind WHEN 'ID_DOCUMENT' THEN 'gwg.onboarding.upload.id'
                ELSE 'gwg.onboarding.upload.extra' END,
    'document', v_dokument::text, NULL,
    jsonb_build_object('fileName', p_file_name, 'mimeType', p_reported_mime_type,
                       'inviteId', v_einladung.id, 'kind', p_kind));
  -- Die Zuordnung steht im Fremdschlüssel des Dokuments; die Liste ist nur noch für ein
  -- App-Rollback da.
  UPDATE public.gwg_onboarding_invite einladung
     SET uploaded_document_ids = einladung.uploaded_document_ids || jsonb_build_array(v_dokument),
         status = 'STARTED',
         updated_at = v_jetzt
   WHERE einladung.id = v_einladung.id;
  RETURN jsonb_build_object('documentId', v_dokument, 'versionId', v_fassung);
END;
$function$;
