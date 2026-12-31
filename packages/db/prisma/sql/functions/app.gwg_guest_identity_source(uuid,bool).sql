CREATE OR REPLACE FUNCTION app.gwg_guest_identity_source(p_document_id uuid, p_view boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_fassung public.document_version;
BEGIN
  IF v_einladung.id IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.gwg_guest_document_ids(v_einladung) datei
                     WHERE datei.document_id = p_document_id) THEN
    RETURN NULL;
  END IF;
  v_fassung := app.gwg_guest_clean_version(v_einladung, p_document_id);
  IF v_fassung.id IS NULL THEN RETURN NULL; END IF;
  IF COALESCE(p_view, TRUE) THEN
    PERFORM app.audit_append_guest(
      'gwg.identity.source.view', 'document', p_document_id::text, NULL,
      jsonb_build_object('clientId', v_einladung.client_id, 'inviteId', v_einladung.id,
                         'versionId', v_fassung.id));
  END IF;
  RETURN (
    SELECT jsonb_build_object(
             'documentId', dokument.id,
             'title', dokument.title,
             'mimeType', COALESCE(v_fassung.mime_type, dokument.mime_type),
             'versionId', v_fassung.id,
             'bucket', v_fassung.storage_bucket,
             'key', v_fassung.storage_key,
             'storageVersionId', v_fassung.storage_version_id,
             'sha256', encode(v_fassung.sha256, 'hex'),
             'sizeBytes', v_fassung.size_bytes::text,
             'pdfPageCount', v_fassung.pdf_page_count)
      FROM public.document dokument
     WHERE dokument.id = p_document_id);
END;
$function$;
