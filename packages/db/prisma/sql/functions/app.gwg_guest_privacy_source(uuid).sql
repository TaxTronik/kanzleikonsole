CREATE OR REPLACE FUNCTION app.gwg_guest_privacy_source(p_tenant_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  WITH einstellung AS (
    SELECT wert.key,
           CASE WHEN wert.key = 'branding'
                THEN jsonb_build_object('displayName', wert.value -> 'displayName')
                ELSE wert.value END AS value
      FROM public.tenant_setting wert
     WHERE wert.tenant_id = p_tenant_id
       AND wert.key IN ('privacy.notice', 'privacy.consent_options', 'branding')
  )
  SELECT jsonb_build_object(
    'tenantName', (SELECT kanzlei.name FROM public.tenant kanzlei WHERE kanzlei.id = p_tenant_id),
    'settings', (SELECT COALESCE(jsonb_object_agg(einstellung.key, einstellung.value), '{}'::jsonb)
                   FROM einstellung),
    'recipients', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'name', anbieter.name, 'category', anbieter.category)
               ORDER BY anbieter.name, anbieter.id), '[]'::jsonb)
        FROM public.service_provider anbieter
       WHERE anbieter.tenant_id = p_tenant_id AND anbieter.has_data_access),
    'optionProviders', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', anbieter.id, 'name', anbieter.name, 'category', anbieter.category,
               'hasDataAccess', anbieter.has_data_access,
               'contractFromDate', anbieter.contract_from_date,
               'contractToDate', anbieter.contract_to_date) ORDER BY anbieter.id), '[]'::jsonb)
        FROM public.service_provider anbieter
        JOIN einstellung ON einstellung.key = 'privacy.consent_options'
       WHERE anbieter.tenant_id = p_tenant_id
         AND jsonb_path_exists(einstellung.value, '$.options[*].serviceProviderId ? (@ == $id)',
                               jsonb_build_object('id', anbieter.id))))
$function$;
