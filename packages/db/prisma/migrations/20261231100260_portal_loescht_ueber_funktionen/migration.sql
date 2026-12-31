-- ACCESS-TENANT-RLS-001: Das Portal löscht über Funktionen.
--
-- DELETE gilt in PostgreSQL für die ganze Tabelle und erlaubt LOCK TABLE in jedem Modus: Eine
-- offene Transaktion des Portals hätte alle Kanzleien vom Lesen abgehalten. Spaltenrechte zum
-- Anlegen und Ändern erlauben das nicht. Jede Funktion löscht nur, was dem angemeldeten Kontakt
-- mit offenem Mandat gehört, und sagt zu fremden und unbekannten Kennungen dasselbe.
BEGIN;

-- Entwurf eines Formularuploads: Speicherjournal und Löschung in einem Schritt. Bisher führte
-- app.journal_open_form_upload_discard nur das Journal.
DROP FUNCTION app.journal_open_form_upload_discard(uuid, text, uuid);

CREATE OR REPLACE FUNCTION app.discard_open_form_upload(p_submission_id uuid, p_field_key text, p_document_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
  v_client_id UUID := app.contact_open_client_id();
  v_request_id UUID;
  v_storage_bucket TEXT;
  v_storage_key TEXT;
  v_storage_version_id TEXT;
  v_sha256 BYTEA;
  v_size_bytes BIGINT;
  v_scan_status TEXT;
  v_orphan_id UUID;
  v_version_count INTEGER;
BEGIN
  IF v_client_id IS NULL THEN
    RAISE EXCEPTION 'Formular-Uploads duerfen nur im gebundenen Mandantenkontext verworfen werden.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM app.clear_guard_markers();

  -- Submission, Feld und Dokument bilden gemeinsam die Autorisierungsgrenze.
  -- Ein geschlossener Request sperrt den Pfad auch dann, wenn eine alte
  -- Submission noch DRAFT/PENDING ist. FOR UPDATE serialisiert mit Submit,
  -- Upload und Kanzlei-Close.
  SELECT fs."request_id"
    INTO v_request_id
    FROM public."form_submission" fs
    JOIN public."form_field" ff
      ON ff."template_id" = fs."template_id"
     AND ff."key" = p_field_key
     AND ff."type" = 'FILE'
    JOIN public."document" d
      ON d."id" = p_document_id
     AND d."tenant_id" = fs."tenant_id"
     AND d."client_id" = fs."client_id"
     AND d."form_submission_id" = fs."id"
     AND d."form_field_key" = ff."key"
   WHERE fs."id" = p_submission_id
     AND fs."tenant_id" = v_tenant_id
     AND fs."client_id" = v_client_id
     AND fs."status" IN ('PENDING', 'DRAFT')
     AND d."classification" = 'GENERAL'
     AND NOT d."requires_payroll_access"
     AND d."deleted_at" IS NULL
   FOR UPDATE OF fs, d;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Formular-Upload ist nicht mehr verwerfbar.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- Request-Zeilen erst nach Submission/Dokument und in stabiler Reihenfolge
  -- sperren. closeRequestAction nimmt beim Status-UPDATE denselben Row-Lock.
  -- Nach einem eventuellen Warten wird der Status in einem neuen READ-COMMITTED-
  -- Snapshot erneut geprueft; ein bereits gewonnener Close kann damit nie von
  -- einem nachlaufenden Portal-Discard ueberholt werden.
  PERFORM r."id"
    FROM public."request" r
   WHERE r."tenant_id" = v_tenant_id
     AND r."client_id" = v_client_id
     AND (
       (v_request_id IS NOT NULL AND r."id" = v_request_id)
       OR
       (v_request_id IS NULL AND r."form_submission_id" = p_submission_id)
     )
   ORDER BY r."id"
   FOR UPDATE;

  IF v_request_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public."request" r
       WHERE r."id" = v_request_id
         AND r."tenant_id" = v_tenant_id
         AND r."client_id" = v_client_id
         AND r."status" IN ('OPEN', 'IN_PROGRESS')
    ) THEN
      RAISE EXCEPTION 'Formular-Upload ist nicht mehr verwerfbar.'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF EXISTS (
    SELECT 1
      FROM public."request" r
     WHERE r."form_submission_id" = p_submission_id
       AND r."tenant_id" = v_tenant_id
       AND r."client_id" = v_client_id
       AND r."status" NOT IN ('OPEN', 'IN_PROGRESS')
  ) THEN
    RAISE EXCEPTION 'Formular-Upload ist nicht mehr verwerfbar.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  SELECT count(*)::INTEGER
    INTO v_version_count
    FROM public."document_version" dv
   WHERE dv."document_id" = p_document_id;
  IF v_version_count <> 1 THEN
    RAISE EXCEPTION 'Formular-Upload besitzt keinen eindeutig loeschbaren Speicherstand.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  SELECT dv."storage_bucket",
         dv."storage_key",
         COALESCE(btrim(dv."storage_version_id"), ''),
         dv."sha256",
         dv."size_bytes",
         dv."scan_status"
    INTO v_storage_bucket,
         v_storage_key,
         v_storage_version_id,
         v_sha256,
         v_size_bytes,
         v_scan_status
    FROM public."document_version" dv
   WHERE dv."document_id" = p_document_id
     AND dv."immutable" = FALSE
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Formular-Upload ist nicht als verwerfbarer Speicherstand abgelegt.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF v_storage_key NOT LIKE ('tenants/' || v_tenant_id::TEXT || '/none/%') THEN
    RAISE EXCEPTION 'Storage-Pfad des Formular-Uploads verletzt die Tenant-Grenze.'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- Solange die Virenprüfung läuft, kann der Worker die Datei gerade ablegen: Der Eintrag ist
  -- dann eine Absicht, deren Datei fehlen darf.
  INSERT INTO public."storage_orphan" AS orphan (
    "tenant_id",
    "source",
    "intent",
    "storage_bucket",
    "storage_key",
    "storage_version_id",
    "sha256",
    "size_bytes",
    "immutable",
    "retention_until",
    "failure",
    "cleanup_claimed_at",
    "cleanup_error",
    "cleaned_at",
    "resolution"
  ) VALUES (
    v_tenant_id,
    'portal.form.file.discard',
    v_scan_status <> 'CLEAN',
    v_storage_bucket,
    v_storage_key,
    v_storage_version_id,
    v_sha256,
    v_size_bytes,
    FALSE,
    NULL,
    'FORM_UPLOAD_DISCARD_INTENT',
    NULL,
    NULL,
    NULL,
    NULL
  )
  ON CONFLICT ("storage_bucket", "storage_key", "storage_version_id")
  DO UPDATE SET
    "source" = EXCLUDED."source",
    "intent" = EXCLUDED."intent",
    "failure" = EXCLUDED."failure",
    "cleanup_claimed_at" = NULL,
    "cleanup_error" = NULL,
    "immutable" = FALSE,
    "retention_until" = NULL,
    "cleaned_at" = NULL,
    "resolution" = NULL
  WHERE orphan."tenant_id" = v_tenant_id
  RETURNING orphan."id" INTO v_orphan_id;

  -- Ein global kollidierender Storage-Identifier eines anderen Tenants darf
  -- selbst fuer den Function-Owner niemals umgehangen werden.
  IF v_orphan_id IS NULL THEN
    RAISE EXCEPTION 'Storage-Identifier kollidiert tenantuebergreifend.'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  DELETE FROM public."document" d WHERE d."id" = p_document_id;
  RETURN v_orphan_id;
END;
$function$;


-- Eigene Planung des Mandats, mit oder ohne ihre Zeilen.
CREATE FUNCTION app.portal_bwa_plan_delete(p_plan_id uuid, p_only_lines boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1
     FROM public.bwa_plan plan
    WHERE plan.id = p_plan_id
      AND plan.tenant_id = app.current_tenant_id()
      AND plan.client_id = app.contact_open_client_id()
      AND plan.created_by_type = 'CLIENT_CONTACT'
      FOR UPDATE;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  IF p_only_lines THEN
    DELETE FROM public.bwa_plan_line zeile WHERE zeile.plan_id = p_plan_id;
  ELSE
    DELETE FROM public.bwa_plan plan WHERE plan.id = p_plan_id;
  END IF;
  RETURN TRUE;
END;
$function$;

-- Eigener Meldevorgang an das Tax-CMS. Ob er gelöscht werden darf, entscheidet das bedingte
-- UPDATE davor (meldevorgang.ts); es sperrt die Zeile bis zum Ende der Transaktion.
CREATE FUNCTION app.portal_tcms_report_delete(p_report_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  DELETE FROM public.tcms_portal_report vorgang
   WHERE vorgang.id = p_report_id
     AND vorgang.tenant_id = app.current_tenant_id()
     AND vorgang.client_id = app.contact_open_client_id()
     AND vorgang.contact_id = app.current_actor_id();
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION
  app.discard_open_form_upload(uuid, text, uuid),
  app.portal_bwa_plan_delete(uuid, boolean),
  app.portal_tcms_report_delete(uuid)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.discard_open_form_upload(uuid, text, uuid),
  app.portal_bwa_plan_delete(uuid, boolean),
  app.portal_tcms_report_delete(uuid)
TO taxtronik_app, taxtronik_owner;

COMMIT;
