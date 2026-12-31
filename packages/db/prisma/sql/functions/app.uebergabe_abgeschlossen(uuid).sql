CREATE OR REPLACE FUNCTION app.uebergabe_abgeschlossen(p_offboarding uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen sperrt und verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN FALSE; END IF;

  PERFORM o.id
     FROM public.mandate_offboarding o
    WHERE o.id = p_offboarding
      AND o.tenant_id = app.current_tenant_id()
      FOR UPDATE;

  RETURN EXISTS (
    SELECT 1
      FROM public.mandate_offboarding o
     WHERE o.id = p_offboarding
       AND o.tenant_id = app.current_tenant_id()
       AND o.completed_at IS NOT NULL
  );
END;
$function$;
