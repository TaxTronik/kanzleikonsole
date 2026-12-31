CREATE OR REPLACE FUNCTION app.gwg_beleg_vorgemerkt(p_alt uuid, p_neu uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen sperrt und verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN FALSE; END IF;

  PERFORM d.id
     FROM public.document d
    WHERE d.id IN (p_alt, p_neu)
      AND d.tenant_id = app.current_tenant_id()
    ORDER BY d.id
      FOR SHARE;

  RETURN EXISTS (
    SELECT 1
      FROM public.document d
     WHERE d.id = p_alt
       AND d.tenant_id = app.current_tenant_id()
       AND d.gwg_destruction_requested_at IS NOT NULL
       AND d.gwg_destroyed_at IS NULL
  );
END;
$function$;
