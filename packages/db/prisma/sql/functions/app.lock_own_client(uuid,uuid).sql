CREATE OR REPLACE FUNCTION app.lock_own_client(p_tenant_id uuid, p_client_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Eine Zeilensperre verlangt unter RLS das Änderungsrecht am Mandanten; ohne es fehlt
  -- die Zeile ohne Fehler. Deshalb läuft die Sperre hier als Eigentümer. Die Funktion
  -- meldet nichts, auch nicht, ob es den Mandanten gibt. Direkt aufgerufen sperrt sie nichts:
  -- Sonst hielte ein übernommenes Portal jeden Mandanten fest, dessen Kennung es kennt.
  IF pg_trigger_depth() = 0 THEN RETURN; END IF;
  PERFORM 1
     FROM public.client c
    WHERE c.tenant_id = p_tenant_id
      AND c.id = p_client_id
      AND c.tenant_id = app.current_tenant_id()
      FOR KEY SHARE;
END;
$function$;
