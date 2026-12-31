CREATE OR REPLACE FUNCTION app.gwg_guest_discard(p_document_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_dokument public.document;
  v_fassung public.document_version;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN 'CLOSED'; END IF;
  SELECT * INTO v_dokument
    FROM public.document dokument
   WHERE dokument.id = p_document_id
     AND dokument.tenant_id = v_einladung.tenant_id
     AND dokument.client_id = v_einladung.client_id
     AND dokument.gwg_onboarding_invite_id = v_einladung.id
     FOR UPDATE;
  IF NOT FOUND THEN RETURN 'GONE'; END IF;
  PERFORM 1 FROM public.document_version fassung
    WHERE fassung.document_id = p_document_id FOR UPDATE;
  SELECT * INTO v_fassung FROM public.document_version fassung
   WHERE fassung.document_id = p_document_id ORDER BY fassung.version_no LIMIT 1;
  IF v_fassung.id IS NULL
     OR v_dokument.classification <> 'GWG_EVIDENCE'
     OR v_dokument.deleted_at IS NOT NULL
     OR v_dokument.gwg_destruction_requested_at IS NOT NULL
     OR v_dokument.gwg_destroyed_at IS NOT NULL
     OR (v_fassung.scan_status = 'CLEAN' AND (NOT v_fassung.immutable
           OR COALESCE(btrim(v_fassung.storage_version_id), '') = ''))
     OR (SELECT count(*) FROM public.document_version fassung
          WHERE fassung.document_id = p_document_id) <> 1
     OR EXISTS (SELECT 1 FROM public.gwg_id_document nachweis
                 WHERE nachweis.document_id = p_document_id) THEN
    RETURN 'BLOCKED';
  END IF;

  -- Die Frist gilt für Nachweise der Prüfung. Was der Mandant vor der Einreichung zurückzieht,
  -- gehört nicht dazu; deshalb ohne Frist, und der Worker hebt die Sperre im Speicher auf.
  INSERT INTO public.storage_orphan (
    tenant_id, source, intent, storage_bucket, storage_key, storage_version_id, sha256,
    size_bytes, immutable, updated_at)
  VALUES (
    v_einladung.tenant_id, 'portal.gwg.discard', v_fassung.storage_version_id IS NULL,
    v_fassung.storage_bucket, v_fassung.storage_key, COALESCE(v_fassung.storage_version_id, ''),
    v_fassung.sha256, v_fassung.size_bytes, FALSE, clock_timestamp());
  PERFORM set_config('app.gwg_discard_document_id', p_document_id::text, TRUE);
  DELETE FROM public.document_version fassung WHERE fassung.document_id = p_document_id;
  PERFORM app.clear_guard_markers();
  UPDATE public.gwg_onboarding_invite einladung
     SET uploaded_document_ids = CASE
           WHEN jsonb_typeof(einladung.uploaded_document_ids) = 'array'
             THEN einladung.uploaded_document_ids - p_document_id::text
           ELSE einladung.uploaded_document_ids END,
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE einladung.id = v_einladung.id;
  DELETE FROM public.document dokument WHERE dokument.id = p_document_id;
  PERFORM app.audit_append_guest(
    'gwg.onboarding.upload.discard', 'document', p_document_id::text,
    jsonb_build_object('title', v_dokument.title, 'inviteId', v_einladung.id),
    '{"discarded": true}');
  RETURN 'DISCARDED';
END;
$function$;
