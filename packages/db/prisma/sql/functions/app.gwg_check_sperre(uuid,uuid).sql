CREATE OR REPLACE FUNCTION app.gwg_check_sperre(p_alt uuid, p_neu uuid, OUT alt_vorhanden boolean, OUT festgeschrieben boolean, OUT alt_vernichtet boolean)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  alt_vorhanden := FALSE;
  festgeschrieben := FALSE;
  alt_vernichtet := FALSE;
  -- Nur für Trigger: Direkt aufgerufen sperrt und verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN; END IF;

  PERFORM gc.id
     FROM public.gwg_check gc
    WHERE gc.id IN (p_alt, p_neu)
      AND gc.tenant_id = app.current_tenant_id()
    ORDER BY gc.id
      FOR SHARE;

  -- Ohne Kanzlei oder Mandant läuft deren Löschkaskade; dann gilt die Prüfung als entfernt.
  SELECT COALESCE(bool_or(gc.id = p_alt), FALSE),
         COALESCE(bool_or(gc.verified_at IS NOT NULL OR gc.status = 'VERIFIED'
                          OR gc.destroyed_at IS NOT NULL), FALSE),
         COALESCE(bool_or(gc.id = p_alt AND gc.destroyed_at IS NOT NULL), FALSE)
    INTO alt_vorhanden, festgeschrieben, alt_vernichtet
    FROM public.gwg_check gc
    JOIN public.tenant t ON t.id = gc.tenant_id
    JOIN public.client c ON c.id = gc.client_id
   WHERE gc.id IN (p_alt, p_neu)
     AND gc.tenant_id = app.current_tenant_id();
END;
$function$;
