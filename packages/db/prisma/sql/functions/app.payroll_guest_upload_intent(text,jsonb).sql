CREATE OR REPLACE FUNCTION app.payroll_guest_upload_intent(p_session text, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_vorgang public.payroll_intake;
  v_sitzung UUID;
  v_anlage UUID;
  v_schluessel TEXT := p_data ->> 'storageKey';
BEGIN
  SELECT * INTO v_vorgang FROM public.payroll_intake vorgang
   WHERE vorgang.id = app.payroll_guest_intake(p_session) FOR UPDATE;
  IF v_vorgang.id IS NULL
     OR v_vorgang.status NOT IN ('DRAFT', 'RETURNED')
     OR v_vorgang.employee_submitted_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  IF (SELECT count(*) FROM public.payroll_attachment anlage
       WHERE anlage.intake_id = v_vorgang.id AND anlage.audience = 'EMPLOYEE') >= 20 THEN
    RAISE EXCEPTION 'Attachment limit';
  END IF;
  -- Dieselbe Form wie app.kontakt_speicherort_frei. Den Schlüssel einer anderen Datei darf der
  -- Gast nicht nennen: Der Worker läse und löschte sie.
  IF COALESCE(v_schluessel !~ ('^tenants/' || v_vorgang.tenant_id::text
        || '/none/\d{4}/\d{2}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.bin$'), TRUE)
     OR EXISTS (SELECT 1 FROM public.document_version t
                 WHERE t.storage_bucket = 'general' AND t.storage_key = v_schluessel)
     OR EXISTS (SELECT 1 FROM public.portal_inbox_attachment t
                 WHERE t.storage_bucket = 'general' AND t.storage_key = v_schluessel)
     OR EXISTS (SELECT 1 FROM public.storage_orphan t
                 WHERE t.storage_bucket = 'general' AND t.storage_key = v_schluessel) THEN
    RAISE EXCEPTION 'Speicherort der Lohnanlage ist nicht zulässig' USING ERRCODE = 'check_violation';
  END IF;
  SELECT sitzung.id INTO v_sitzung FROM public.payroll_guest_session sitzung
   WHERE sitzung.token_hash = p_session;
  INSERT INTO public.payroll_attachment (
    tenant_id, intake_id, audience, uploaded_by, revision, filename, mime_type,
    storage_bucket, storage_key, sha256, size_bytes)
  VALUES (
    v_vorgang.tenant_id, v_vorgang.id, 'EMPLOYEE', v_sitzung, v_vorgang.revision,
    p_data ->> 'filename', p_data ->> 'mimeType', 'general', v_schluessel,
    p_data ->> 'sha256', (p_data ->> 'sizeBytes')::bigint)
  RETURNING id INTO v_anlage;
  RETURN v_anlage;
END;
$function$;
