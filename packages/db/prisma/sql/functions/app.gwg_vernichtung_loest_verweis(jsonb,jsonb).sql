CREATE OR REPLACE FUNCTION app.gwg_vernichtung_loest_verweis(p_alt jsonb, p_neu jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  beleg TEXT := current_setting('app.gwg_destroy_document_id', TRUE);
BEGIN
  IF COALESCE(beleg, '') = '' OR CURRENT_USER IS DISTINCT FROM (
    SELECT pg_get_userbyid(p.proowner)
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure('app.destroy_gwg_document_versions(uuid)')
  ) THEN
    RETURN FALSE;
  END IF;
  RETURN NOT EXISTS (
    SELECT 1
      FROM jsonb_each_text(p_alt) alt
      JOIN jsonb_each_text(p_neu) neu USING (key)
     WHERE neu.value IS DISTINCT FROM alt.value
       AND (neu.value IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM public.document_version v
          WHERE v.id::text = alt.value AND v.document_id::text = beleg
       ))
  );
END
$function$;
