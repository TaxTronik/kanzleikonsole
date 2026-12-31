CREATE OR REPLACE FUNCTION app.client_scope_list()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  -- Nie NULL: Ein Vergleich mit einer leeren Liste hat ein Ergebnis, einer mit NULL nicht.
  SELECT CASE app.client_scope()
    WHEN 'EXCEPT' THEN ARRAY(
      SELECT client.id
        FROM public.client client
       WHERE client.tenant_id = app.current_tenant_id()
         AND client.vertraulich
         AND client.id <> ALL ((SELECT app.own_client_ids())::uuid[])
    )
    WHEN 'ONLY' THEN app.own_client_ids()
    ELSE '{}'::uuid[]
  END
$function$;
