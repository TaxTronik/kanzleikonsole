-- MANDATE-STRUCTURE-001.
--
-- Die an eine GwG-Prüfung gebundene Beteiligungsstruktur verschwand für alle,
-- sobald einer der verknüpften Mandanten anonymisiert wurde. Die Anwendung gibt
-- einen solchen Mandanten jetzt nur noch als neutralen Knoten aus; die Bindung
-- bleibt deshalb als Verlauf lesbar. Der Zugriff auf den Ausgangsmandanten und
-- auf alle verknüpften Akten ist weiter Voraussetzung.
--
-- Neue Bindungen auf eine Version mit anonymisiertem Mandanten bleiben
-- ausgeschlossen: Die Policy zum Anlegen prüft das nun selbst.
BEGIN;

CREATE OR REPLACE FUNCTION app.gwg_structure_binding_allowed(tid uuid, cid uuid, checkid uuid, svid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
 SELECT tid=app.current_tenant_id() AND EXISTS(SELECT 1 FROM gwg_check g JOIN client c ON c.id=g.client_id WHERE g.id=checkid AND g.tenant_id=tid AND g.client_id=cid AND c.anonymized_at IS NULL AND
 (app.current_actor_type()='SYSTEM' OR (app.current_actor_type()='STAFF' AND g.destroyed_at IS NULL
 AND app.notification_staff_can_access_client(tid,app.current_actor_id(),cid)
 AND EXISTS(SELECT 1 FROM mandate_structure_version v WHERE v.id=svid AND v.tenant_id=tid AND v.client_id=cid)
 AND NOT EXISTS(SELECT 1 FROM mandate_structure_node n WHERE n.version_id=svid AND n.linked_client_id IS NOT NULL AND NOT app.notification_staff_can_access_client(tid,app.current_actor_id(),n.linked_client_id)))))
$function$;

DROP POLICY gwg_structure_binding_create ON public.gwg_structure_binding;
CREATE POLICY gwg_structure_binding_create ON public.gwg_structure_binding
  FOR INSERT
  WITH CHECK (
    created_by = app.current_actor_id()
    AND app.current_actor_type() = 'STAFF'
    AND app.gwg_structure_binding_allowed(tenant_id, client_id, gwg_check_id, structure_version_id)
    AND NOT EXISTS (
      SELECT 1
        FROM public.mandate_structure_node node
        JOIN public.client linked ON linked.id = node.linked_client_id
       WHERE node.version_id = gwg_structure_binding.structure_version_id
         AND linked.anonymized_at IS NOT NULL
    )
  );

COMMIT;
