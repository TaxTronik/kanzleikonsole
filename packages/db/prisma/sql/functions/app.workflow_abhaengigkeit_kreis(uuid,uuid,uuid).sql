CREATE OR REPLACE FUNCTION app.workflow_abhaengigkeit_kreis(p_tenant uuid, p_vorleistung uuid, p_folge uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen verrät die Funktion nichts. Die Kanzlei gibt die Zeile
  -- vor; beide Schritte hat der Trigger schon mit den Rechten des Aufrufers geprüft.
  RETURN pg_trigger_depth() > 0 AND EXISTS (
    WITH RECURSIVE reachable(id) AS (
      SELECT d.successor_item_id
        FROM public.workflow_dependency d
       WHERE d.predecessor_item_id = p_folge AND d.tenant_id = p_tenant
      UNION
      SELECT d.successor_item_id
        FROM public.workflow_dependency d
        JOIN reachable r ON d.predecessor_item_id = r.id
       WHERE d.tenant_id = p_tenant
    )
    SELECT 1 FROM reachable WHERE id = p_vorleistung
  );
END;
$function$;
