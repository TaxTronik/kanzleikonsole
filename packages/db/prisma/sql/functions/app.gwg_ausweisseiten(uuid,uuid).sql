CREATE OR REPLACE FUNCTION app.gwg_ausweisseiten(p_check uuid, p_set uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN 0; END IF;

  RETURN (
    SELECT COUNT(*)::integer
      FROM public.gwg_id_document gid
      JOIN public.gwg_check gc ON gc.id = gid.gwg_check_id
     WHERE (gid.gwg_check_id = p_check OR gid.document_set_id = p_set)
       AND gc.tenant_id = app.current_tenant_id()
  );
END;
$function$;
