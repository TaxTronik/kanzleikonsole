-- CLIENT-FEEDBACK-001 / TAX-NOTICE-DECISION-001 / REQ-LIFECYCLE-001 /
-- ACCESS-TENANT-RLS-001.
--
-- app.interaction_request beantwortet, ob eine Anforderung zu einer persönlichen
-- Anfrage gehört, bisher nur für Portal-Kontakte. Antworten per eingehender Mail
-- verarbeitet der Systemkontext. Er sieht client_interaction nicht und erhielt
-- immer FALSE; eine andere Person desselben Mandanten konnte die Anfrage so
-- abschließen.
--
-- Neu ist die Auskunft für SYSTEM im eigenen Tenant, weiterhin nur als Ja oder
-- Nein. Für Portal-Kontakte gilt unverändert die aktive Zuordnung zum Mandanten,
-- für alle übrigen Akteure FALSE. Rechte und Eigentümer der Funktion bleiben.
BEGIN;

CREATE OR REPLACE FUNCTION app.interaction_request(p_request_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT EXISTS (
   SELECT 1
     FROM public.client_interaction i
    WHERE i.request_id = p_request_id
      AND i.tenant_id = app.current_tenant_id()
      AND (
        app.current_actor_type() = 'SYSTEM'
        OR (
          app.current_actor_type() = 'CLIENT_CONTACT'
          AND EXISTS (
            SELECT 1
              FROM public.client_contact c
             WHERE c.id = app.current_actor_id()
               AND c.client_id = i.client_id
               AND c.tenant_id = i.tenant_id
               AND c.active
          )
        )
      )
 );
$function$;

COMMIT;
