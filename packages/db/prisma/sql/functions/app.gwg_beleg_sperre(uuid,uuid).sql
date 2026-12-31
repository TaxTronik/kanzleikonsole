CREATE OR REPLACE FUNCTION app.gwg_beleg_sperre(p_alt uuid, p_neu uuid, OUT zugeordnet boolean, OUT vorgemerkt boolean)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  zugeordnet := FALSE;
  vorgemerkt := FALSE;
  -- Nur für Trigger: Direkt aufgerufen sperrt und verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN; END IF;

  PERFORM d.id
     FROM public.document d
    WHERE d.id IN (p_alt, p_neu)
      AND d.tenant_id = app.current_tenant_id()
    ORDER BY d.id
      FOR UPDATE;

  zugeordnet := EXISTS (
    SELECT 1
      FROM public.gwg_id_document gid
      JOIN public.gwg_check gc ON gc.id = gid.gwg_check_id
      JOIN public.tenant t ON t.id = gc.tenant_id
     WHERE gid.document_id IN (p_alt, p_neu)
       AND gc.tenant_id = app.current_tenant_id()
  );
  vorgemerkt := EXISTS (
    SELECT 1
      FROM public.document d
     WHERE d.id IN (p_alt, p_neu)
       AND d.tenant_id = app.current_tenant_id()
       AND d.gwg_destruction_requested_at IS NOT NULL
  );
END;
$function$;
