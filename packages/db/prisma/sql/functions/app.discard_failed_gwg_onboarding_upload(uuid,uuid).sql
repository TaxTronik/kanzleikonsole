CREATE OR REPLACE FUNCTION app.discard_failed_gwg_onboarding_upload(p_invite_id uuid, p_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  v_version_count INTEGER;
  v_pending_count INTEGER;
BEGIN
  IF app.current_tenant_id() IS NULL OR app.current_actor_type() IS DISTINCT FROM 'SYSTEM' THEN
    RAISE EXCEPTION 'Gescheiterte GwG-Uploads dürfen nur im gebundenen Systemkontext entfernt werden.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Dieselbe Reihenfolge wie Upload und Verwerfen: Einladung, Dokument, Version.
  PERFORM d."id"
    FROM public."gwg_onboarding_invite" inv
    JOIN public."document" d
      ON d."gwg_onboarding_invite_id" = inv."id"
     AND d."tenant_id" = inv."tenant_id"
     AND d."client_id" = inv."client_id"
   WHERE inv."id" = p_invite_id
     AND inv."tenant_id" = app.current_tenant_id()
     AND d."id" = p_document_id
     AND d."classification" = 'GWG_EVIDENCE'
     AND d."deleted_at" IS NULL
     AND d."gwg_destruction_requested_at" IS NULL
     AND d."gwg_destroyed_at" IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM public."gwg_id_document" gid
        WHERE gid."document_id" = d."id"
     )
   FOR UPDATE OF inv, d;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gescheiterter GwG-Upload ist nicht entfernbar.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  PERFORM dv."id"
    FROM public."document_version" dv
   WHERE dv."document_id" = p_document_id
   FOR UPDATE;
  SELECT count(*)::INTEGER,
         count(*) FILTER (
           WHERE dv."scan_status" = 'PENDING'
             AND dv."scan_completed_at" IS NULL
             AND dv."storage_version_id" IS NULL
         )::INTEGER
    INTO v_version_count, v_pending_count
    FROM public."document_version" dv
   WHERE dv."document_id" = p_document_id;
  IF v_version_count <> 1 OR v_pending_count <> 1 THEN
    RAISE EXCEPTION 'GwG-Upload ist bereits abgeschlossen und bleibt erhalten.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  PERFORM set_config('app.gwg_failed_upload_document_id', p_document_id::TEXT, TRUE);
  DELETE FROM public."document_version" WHERE "document_id" = p_document_id;
  DELETE FROM public."document" WHERE "id" = p_document_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gescheiterter GwG-Upload konnte nicht entfernt werden.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  PERFORM set_config('app.gwg_failed_upload_document_id', '', TRUE);
END;
$function$;
