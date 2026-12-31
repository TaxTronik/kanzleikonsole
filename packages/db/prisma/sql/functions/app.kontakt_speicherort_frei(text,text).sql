CREATE OR REPLACE FUNCTION app.kontakt_speicherort_frei(p_bucket text, p_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT coalesce(
    app.current_actor_type() = 'CLIENT_CONTACT'
    AND p_key ~ ('^tenants/' || app.current_tenant_id()::text || '/'
          || CASE p_bucket WHEN 'general' THEN 'none' WHEN 'gobd' THEN 'gobd' END
          || '/\d{4}/\d{2}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.bin$')
    AND NOT EXISTS (SELECT 1 FROM public.document_version t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.storage_orphan t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.payroll_attachment t WHERE t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.portal_inbox_attachment t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.dsgvo_export t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.audit_archive t
                     WHERE t.storage_bucket = p_bucket AND t.storage_key = p_key)
    AND NOT EXISTS (SELECT 1 FROM public.risk_analysis t
                     WHERE (t.raw_result_bucket = p_bucket AND t.raw_result_key = p_key)
                        OR (t.archive_bucket = p_bucket AND t.archive_key = p_key)),
    FALSE)
$function$;
