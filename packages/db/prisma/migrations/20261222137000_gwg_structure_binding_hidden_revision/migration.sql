-- GWG-BENEFICIAL-OWNERS-001, MANDATE-STRUCTURE-001
-- Eine Übernahme, deren Struktur einen unzugänglichen Mandanten verknüpft, verbirgt die
-- Zeilenrichtlinie. Anwendung und Wächter zählten nur die sichtbaren Übernahmen: Die nächste
-- erhielt eine schon vergebene Nummer und scheiterte bei jedem Versuch am eindeutigen Schlüssel.
-- Die letzte Nummer zählt jetzt alle Übernahmen der Prüfung. Sie erfährt nur, wer den Mandanten
-- der Prüfung sehen darf; Inhalt, Vermerk und Verknüpfungen bleiben verborgen.
--
-- Aufwand beim Deploy: legt eine Funktion an und ersetzt eine, liest keine Zeilen. Der bisherige
-- Stand der Anwendung läuft unverändert weiter.
BEGIN;

CREATE FUNCTION app.gwg_structure_binding_revision(checkid uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
 SELECT coalesce(max(b.revision),0) FROM gwg_structure_binding b
 WHERE b.gwg_check_id=checkid AND b.tenant_id=app.current_tenant_id()
 AND (app.current_actor_type()='SYSTEM' OR (app.current_actor_type()='STAFF'
 AND app.notification_staff_can_access_client(b.tenant_id,app.current_actor_id(),b.client_id)))
$function$;
REVOKE ALL ON FUNCTION app.gwg_structure_binding_revision(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.gwg_structure_binding_revision(uuid) TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.guard_gwg_structure_binding()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
DECLARE g RECORD; latest_revision INTEGER;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF pg_trigger_depth()>1 AND OLD.destroyed_at IS NULL AND NEW.destroyed_at IS NOT NULL AND NEW.structure_version_id IS NULL AND NEW.structure_hash IS NULL AND NEW.note IS NULL
   AND (to_jsonb(NEW)-'structure_version_id'-'structure_hash'-'note'-'destroyed_at')=(to_jsonb(OLD)-'structure_version_id'-'structure_hash'-'note'-'destroyed_at')
   AND EXISTS(SELECT 1 FROM gwg_check WHERE id=NEW.gwg_check_id AND destroyed_at=NEW.destroyed_at) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'GwG structure bindings are immutable';
 ELSIF TG_OP='DELETE' THEN RAISE EXCEPTION 'GwG structure bindings are immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('gwg-check-lifecycle:'||NEW.tenant_id::text||':'||NEW.client_id::text,0));
 SELECT * INTO g FROM gwg_check WHERE id=NEW.gwg_check_id FOR UPDATE;
 IF g.id IS NULL OR g.tenant_id<>NEW.tenant_id OR g.client_id<>NEW.client_id OR g.status<>'DRAFT' OR g.destroyed_at IS NOT NULL
 OR EXISTS(SELECT 1 FROM gwg_check newer WHERE newer.client_id=g.client_id AND newer.tenant_id=g.tenant_id AND (newer.created_at,newer.id)>(g.created_at,g.id)) THEN RAISE EXCEPTION 'latest open draft check required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM mandate_structure_version WHERE id=NEW.structure_version_id AND tenant_id=NEW.tenant_id AND client_id=NEW.client_id AND content_hash=NEW.structure_hash)
 OR NOT EXISTS(SELECT 1 FROM staff_user WHERE id=NEW.created_by AND tenant_id=NEW.tenant_id AND active) OR NEW.destroyed_at IS NOT NULL OR NEW.note IS NULL OR length(trim(NEW.note))<10 THEN RAISE EXCEPTION 'invalid bound structure version'; END IF;
 -- Verborgene Übernahmen zählen mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
 SELECT greatest(coalesce(max(revision),0),app.gwg_structure_binding_revision(NEW.gwg_check_id)) INTO latest_revision FROM gwg_structure_binding WHERE gwg_check_id=NEW.gwg_check_id;
 IF NEW.revision<>latest_revision+1 THEN RAISE EXCEPTION 'stale structure binding revision'; END IF;
 RETURN NEW;
END $function$;

COMMIT;
