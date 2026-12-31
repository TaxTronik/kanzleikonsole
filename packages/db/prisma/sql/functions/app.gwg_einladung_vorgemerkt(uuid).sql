CREATE OR REPLACE FUNCTION app.gwg_einladung_vorgemerkt(p_invite uuid)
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
      FROM public.document d
     WHERE d.gwg_onboarding_invite_id = p_invite
       AND d.tenant_id = app.current_tenant_id()
       AND d.gwg_destruction_requested_at IS NOT NULL
       AND d.gwg_destroyed_at IS NULL
  );
END;
$function$;
