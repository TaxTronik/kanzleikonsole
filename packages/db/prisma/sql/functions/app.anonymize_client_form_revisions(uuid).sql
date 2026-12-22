CREATE OR REPLACE FUNCTION app.anonymize_client_form_revisions(p_client_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant uuid := app.current_tenant_id();
  v_count integer;
BEGIN
  IF p_client_id IS NULL
    OR NOT COALESCE(app.risk_retention_redaction_allowed(v_tenant, p_client_id), FALSE) THEN
    RAISE EXCEPTION 'Form revision anonymization is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.form_submission_revision revision
     SET answers = '{"anonymized": true}'::jsonb
    FROM public.form_submission submission
   WHERE submission.id = revision.submission_id
     AND submission.tenant_id = v_tenant
     AND submission.client_id = p_client_id
     AND revision.tenant_id = v_tenant
     AND revision.answers IS DISTINCT FROM '{"anonymized": true}'::jsonb;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$function$;
