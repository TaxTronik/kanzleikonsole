CREATE OR REPLACE FUNCTION app.gwg_check_ueberholt(p_check uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen verrät die Funktion nichts.
  RETURN pg_trigger_depth() > 0 AND EXISTS (
    SELECT 1
      FROM public.gwg_check g
      JOIN public.gwg_check newer
        ON newer.client_id = g.client_id
       AND newer.tenant_id = g.tenant_id
       AND (newer.created_at, newer.id) > (g.created_at, g.id)
     WHERE g.id = p_check
       AND g.tenant_id = app.current_tenant_id()
  );
END;
$function$;
