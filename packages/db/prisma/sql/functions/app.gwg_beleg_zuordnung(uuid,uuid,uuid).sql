CREATE OR REPLACE FUNCTION app.gwg_beleg_zuordnung(p_document uuid, p_tenant uuid, p_client uuid, OUT zugeordnet boolean, OUT anderer_mandant boolean)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  zugeordnet := FALSE;
  anderer_mandant := FALSE;
  -- Nur für Trigger: Direkt aufgerufen verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN; END IF;

  SELECT COALESCE(bool_or(TRUE), FALSE),
         COALESCE(bool_or(gc.tenant_id IS DISTINCT FROM p_tenant
                          OR gc.client_id IS DISTINCT FROM p_client), FALSE)
    INTO zugeordnet, anderer_mandant
    FROM public.gwg_id_document gid
    JOIN public.gwg_check gc ON gc.id = gid.gwg_check_id
   WHERE gid.document_id = p_document
     AND gc.tenant_id = app.current_tenant_id();
END;
$function$;
