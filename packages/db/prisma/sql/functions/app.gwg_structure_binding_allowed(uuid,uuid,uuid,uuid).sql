CREATE OR REPLACE FUNCTION app.gwg_structure_binding_allowed(tid uuid, cid uuid, checkid uuid, svid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT tid=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.gwg_check g JOIN public.client c ON c.id=g.client_id WHERE g.id=checkid AND g.tenant_id=tid AND g.client_id=cid AND c.anonymized_at IS NULL AND
 (app.current_actor_type()='SYSTEM' OR (app.current_actor_type()='STAFF' AND g.destroyed_at IS NULL
 AND app.notification_staff_can_access_client(tid,app.current_actor_id(),cid)
 AND EXISTS(SELECT 1 FROM public.mandate_structure_version v WHERE v.id=svid AND v.tenant_id=tid AND v.client_id=cid)
 AND NOT EXISTS(SELECT 1 FROM public.mandate_structure_node n WHERE n.version_id=svid AND n.linked_client_id IS NOT NULL AND NOT app.notification_staff_can_access_client(tid,app.current_actor_id(),n.linked_client_id)))))
$function$;
