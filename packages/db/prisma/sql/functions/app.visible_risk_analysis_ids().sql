CREATE OR REPLACE FUNCTION app.visible_risk_analysis_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid := app.current_tenant_id();
  umfang text := app.client_scope();
  liste uuid[];
BEGIN
  IF umfang IS NULL OR app.current_actor_type() IS DISTINCT FROM 'STAFF' THEN
    RETURN;
  END IF;
  liste := app.client_scope_list();
  RETURN QUERY
    SELECT analysis.id
      FROM public.risk_analysis analysis
     WHERE analysis.tenant_id = kanzlei
       AND CASE umfang
         WHEN 'ALL' THEN TRUE
         -- Nur eigene Mandanten; an ihnen sind auch vertrauliche Analysen sichtbar.
         WHEN 'ONLY' THEN analysis.client_id = ANY (liste)
         -- Analysen ohne Mandant sieht nur die Leitung. Ohne IS NOT NULL hinge das an der Liste:
         -- NULL <> ALL ist bei leerer Liste wahr.
         WHEN 'EXCEPT' THEN analysis.client_id IS NOT NULL
           AND analysis.client_id <> ALL (liste)
           AND (
             NOT analysis.vertraulich
             OR analysis.client_id IN (SELECT app.own_client_id_set())
           )
         ELSE FALSE
       END;
END;
$function$;
