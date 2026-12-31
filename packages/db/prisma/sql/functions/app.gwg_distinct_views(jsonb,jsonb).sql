CREATE OR REPLACE FUNCTION app.gwg_distinct_views(p_front jsonb, p_back jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_front -> 'versionId' = p_back -> 'versionId'
     AND (p_front - ARRAY['side', 'rotation']) <> (p_back - ARRAY['side', 'rotation'])
$function$;
