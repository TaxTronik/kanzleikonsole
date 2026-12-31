-- GWG-RETENTION-DESTRUCTION-001, GWG-IDENTIFICATION-EVIDENCE-001, GWG-REPRESENTATIVE-AUTHORITY-001,
-- GWG-BENEFICIAL-OWNERS-001, GWG-ACTIVATION-GATE-001, ACCESS-TENANT-RLS-001
-- Die GwG-Wächter lasen Prüfungen, Belege und Ausweisseiten mit den Rechten des Aufrufers. Eine
-- Zeile, die ihm der Zeilenschutz verbirgt, galt als nicht vorhanden: Der zugeordnete Beleg
-- bekam eine neue Fassung, der verifizierte Stand wurde änderbar, die Vernichtungsvormerkung
-- hielt nichts mehr fest, und die Sperre gegen gleichzeitige Vorgänge entfiel ohne Meldung.
--
-- Kleine Funktionen mit Eigentümerrecht sperren und lesen jetzt zusätzlich alle Zeilen der
-- eigenen Kanzlei und antworten nur mit Ja, Nein oder einer Anzahl, und nur aus Triggern. Die
-- Wächter selbst behalten das Aufruferrecht: Ihre Ausnahme für die Vernichtung hängt an
-- CURRENT_USER und stünde mit Eigentümerrecht jedem offen, der die Sitzungsvariable setzt.
--
-- Zwei Wächter kennen keine solche Ausnahme und laufen ganz mit Eigentümerrecht. Ein Vertreter,
-- dessen Prüfung nicht lesbar ist, wird abgelehnt; bisher entfiel die Prüfung der Mandantenart.
--
-- Aufwand beim Deploy: legt Funktionen an und ersetzt welche, liest keine Zeilen. Der
-- bisherige Stand der Anwendung läuft unverändert weiter.
BEGIN;

CREATE FUNCTION app.gwg_check_sperre(p_alt uuid, p_neu uuid, OUT alt_vorhanden boolean, OUT festgeschrieben boolean, OUT alt_vernichtet boolean)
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
REVOKE ALL ON FUNCTION app.gwg_check_sperre(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.gwg_check_sperre(uuid,uuid) TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.gwg_beleg_sperre(p_alt uuid, p_neu uuid, OUT zugeordnet boolean, OUT vorgemerkt boolean)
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
REVOKE ALL ON FUNCTION app.gwg_beleg_sperre(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.gwg_beleg_sperre(uuid,uuid) TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.gwg_beleg_vorgemerkt(p_alt uuid, p_neu uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen sperrt und verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN FALSE; END IF;

  PERFORM d.id
     FROM public.document d
    WHERE d.id IN (p_alt, p_neu)
      AND d.tenant_id = app.current_tenant_id()
    ORDER BY d.id
      FOR SHARE;

  RETURN EXISTS (
    SELECT 1
      FROM public.document d
     WHERE d.id = p_alt
       AND d.tenant_id = app.current_tenant_id()
       AND d.gwg_destruction_requested_at IS NOT NULL
       AND d.gwg_destroyed_at IS NULL
  );
END;
$function$;
REVOKE ALL ON FUNCTION app.gwg_beleg_vorgemerkt(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.gwg_beleg_vorgemerkt(uuid,uuid) TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.gwg_beleg_zuordnung(p_document uuid, p_tenant uuid, p_client uuid, OUT zugeordnet boolean, OUT anderer_mandant boolean)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  zugeordnet := FALSE;
  anderer_mandant := FALSE;
  -- Nur für Trigger: Direkt aufgerufen verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN; END IF;

  SELECT COALESCE(bool_or(TRUE), FALSE),
         COALESCE(bool_or(gc.tenant_id IS DISTINCT FROM p_tenant
                          OR gc.client_id IS DISTINCT FROM p_client), FALSE)
    INTO zugeordnet, anderer_mandant
    FROM public.gwg_id_document gid
    JOIN public.gwg_check gc ON gc.id = gid.gwg_check_id
   WHERE gid.document_id = p_document
     AND gc.tenant_id = app.current_tenant_id();
END;
$function$;
REVOKE ALL ON FUNCTION app.gwg_beleg_zuordnung(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.gwg_beleg_zuordnung(uuid,uuid,uuid) TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.gwg_einladung_vorgemerkt(p_invite uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen verrät die Funktion nichts.
  RETURN pg_trigger_depth() > 0 AND EXISTS (
    SELECT 1
      FROM public.document d
     WHERE d.gwg_onboarding_invite_id = p_invite
       AND d.tenant_id = app.current_tenant_id()
       AND d.gwg_destruction_requested_at IS NOT NULL
       AND d.gwg_destroyed_at IS NULL
  );
END;
$function$;
REVOKE ALL ON FUNCTION app.gwg_einladung_vorgemerkt(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.gwg_einladung_vorgemerkt(uuid) TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.gwg_check_ueberholt(p_check uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen verrät die Funktion nichts.
  RETURN pg_trigger_depth() > 0 AND EXISTS (
    SELECT 1
      FROM public.gwg_check g
      JOIN public.gwg_check newer
        ON newer.client_id = g.client_id
       AND newer.tenant_id = g.tenant_id
       AND (newer.created_at, newer.id) > (g.created_at, g.id)
     WHERE g.id = p_check
       AND g.tenant_id = app.current_tenant_id()
  );
END;
$function$;
REVOKE ALL ON FUNCTION app.gwg_check_ueberholt(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.gwg_check_ueberholt(uuid) TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.gwg_ausweisseiten(p_check uuid, p_set uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN 0; END IF;

  RETURN (
    SELECT COUNT(*)::integer
      FROM public.gwg_id_document gid
      JOIN public.gwg_check gc ON gc.id = gid.gwg_check_id
     WHERE (gid.gwg_check_id = p_check OR gid.document_set_id = p_set)
       AND gc.tenant_id = app.current_tenant_id()
  );
END;
$function$;
REVOKE ALL ON FUNCTION app.gwg_ausweisseiten(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.gwg_ausweisseiten(uuid,uuid) TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.block_version_during_gwg_destruction()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  old_document UUID;
  new_document UUID;
  target_document UUID;
  authorized_delete BOOLEAN := FALSE;
  protected_copy BOOLEAN := FALSE;
  beleg RECORD;
BEGIN
  -- Nachtrag des Dateityps: keine Aenderung am Beweisinhalt. Wer ihn setzen darf,
  -- prueft document_version_mime_type_protect.
  IF TG_OP = 'UPDATE' THEN
    IF OLD."mime_type" IS NULL
       AND NEW."mime_type" IS NOT NULL
       AND (to_jsonb(NEW) - 'mime_type') = (to_jsonb(OLD) - 'mime_type') THEN
      RETURN NEW;
    END IF;
    -- Hoeherstufung: dieselben Bytes als geschuetzte Kopie mit eigener Objektversion.
    protected_copy := NOT OLD."immutable" AND NEW."immutable"
      AND btrim(COALESCE(NEW."storage_version_id", '')) <> ''
      AND (to_jsonb(NEW) - ARRAY['storage_bucket','storage_key','storage_version_id','immutable'])
        = (to_jsonb(OLD) - ARRAY['storage_bucket','storage_key','storage_version_id','immutable']);
  END IF;

  IF TG_OP <> 'INSERT' THEN
    old_document := OLD."document_id";
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_document := NEW."document_id";
  END IF;
  target_document := COALESCE(new_document, old_document);

  -- Verborgene Belege und Zuordnungen zählen mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
  SELECT * INTO beleg FROM app.gwg_beleg_sperre(old_document, new_document);
  PERFORM d."id"
    FROM public."document" d
   WHERE d."id" = old_document OR d."id" = new_document
   ORDER BY d."id"
   FOR UPDATE;

  IF TG_OP = 'DELETE' THEN
    authorized_delete := COALESCE((
      (
        current_setting('app.gwg_destroy_document_id', TRUE) = target_document::TEXT
        AND CURRENT_USER = (
          SELECT pg_get_userbyid(p.proowner)
            FROM pg_catalog.pg_proc p
           WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_document_versions(uuid)')
        )
      ) OR (
        current_setting('app.gwg_discard_document_id', TRUE) = target_document::TEXT
        AND CURRENT_USER = (
          SELECT pg_get_userbyid(p.proowner)
            FROM pg_catalog.pg_proc p
           WHERE p.oid = pg_catalog.to_regprocedure(
             'app.discard_open_gwg_onboarding_document(uuid,uuid)'
           )
        )
      )
    ), FALSE);
  END IF;

  IF (beleg.zugeordnet OR EXISTS (
    SELECT 1
      FROM public."gwg_id_document" gid
      JOIN public."gwg_check" gc ON gc."id" = gid."gwg_check_id"
      JOIN public."tenant" t ON t."id" = gc."tenant_id"
     WHERE gid."document_id" = old_document OR gid."document_id" = new_document
  )) AND NOT authorized_delete AND NOT protected_copy THEN
    RAISE EXCEPTION 'Zugeordneter GwG-Beweisinhalt ist unveraenderlich; neues Dokument anlegen und erneut zuordnen.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF (beleg.vorgemerkt OR EXISTS (
    SELECT 1 FROM public."document" d
     WHERE (d."id" = old_document OR d."id" = new_document)
       AND d."gwg_destruction_requested_at" IS NOT NULL
  )) AND NOT authorized_delete THEN
    RAISE EXCEPTION 'GwG-Dokument befindet sich in Vernichtung; neue Version nicht zulässig.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION app.guard_gwg_document_invite_and_claim()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  authorized_finalization BOOLEAN := FALSE;
  zuordnung RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD."gwg_destruction_requested_at" IS NOT NULL OR OLD."gwg_destroyed_at" IS NOT NULL)
       AND EXISTS (SELECT 1 FROM "tenant" t WHERE t."id" = OLD."tenant_id")
    THEN
      RAISE EXCEPTION 'GwG-Vernichtungsclaim/-nachweis darf nicht hart gelöscht werden.'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW."gwg_onboarding_invite_id" IS NOT NULL
     AND NEW."classification" <> 'GWG_EVIDENCE'
  THEN
    RAISE EXCEPTION 'Dokumente aus einem GwG-Invite müssen als GWG_EVIDENCE klassifiziert sein.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."gwg_onboarding_invite_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "gwg_onboarding_invite" inv
     WHERE inv."id" = NEW."gwg_onboarding_invite_id"
       AND inv."tenant_id" = NEW."tenant_id"
       AND inv."client_id" = NEW."client_id"
  ) THEN
    RAISE EXCEPTION 'GwG-Invite gehört nicht zu Tenant und Mandant des Dokuments.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  -- Die Vorwärtsprüfung am gwg_id_document schützt nur das Anlegen der
  -- Relation. Ohne diese Rückwärtsprüfung könnte ein bereits verknüpfter
  -- Beleg anschließend umklassifiziert oder in einen anderen Mandanten-/
  -- Tenant-Scope verschoben werden.
  -- Verborgene Zuordnungen zählen mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
  SELECT * INTO zuordnung
    FROM app.gwg_beleg_zuordnung(
      CASE WHEN TG_OP = 'UPDATE' THEN OLD."id" END, NEW."tenant_id", NEW."client_id"
    );
  IF TG_OP = 'UPDATE' AND ((zuordnung.zugeordnet AND NEW."classification" <> 'GWG_EVIDENCE')
    OR zuordnung.anderer_mandant OR EXISTS (
    SELECT 1
      FROM "gwg_id_document" gid
      JOIN "gwg_check" gc ON gc."id" = gid."gwg_check_id"
     WHERE gid."document_id" = OLD."id"
       AND (
         NEW."classification" <> 'GWG_EVIDENCE'
         OR NEW."tenant_id" IS DISTINCT FROM gc."tenant_id"
         OR NEW."client_id" IS DISTINCT FROM gc."client_id"
       )
  )) THEN
    RAISE EXCEPTION 'Verknüpfter GwG-Beleg darf Klassifikation oder Tenant-/Mandanten-Scope nicht verlassen.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    authorized_finalization := COALESCE((
      current_setting('app.gwg_destroy_document_id', TRUE) = OLD."id"::TEXT
      AND CURRENT_USER = (
        SELECT pg_get_userbyid(p.proowner)
          FROM pg_catalog.pg_proc p
         WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_document_versions(uuid)')
      )
    ), FALSE);
  END IF;

  -- Ein bereits zugeordneter GwG-Beleg ist nicht nur inhaltlich, sondern auch
  -- in seiner Sichtbarkeit Teil des Pruefungs-Snapshots. Die Dokumentzeile ist
  -- beim UPDATE bereits exklusiv gesperrt; der Gegen-Guard am
  -- gwg_id_document nimmt dieselbe Zeile FOR SHARE. Dadurch serialisieren
  -- Zuordnung und Soft-Delete in beide Richtungen race-sicher. Das
  -- Wiederherstellen eines inkonsistenten Legacy-Altbestands bleibt erlaubt.
  IF TG_OP = 'UPDATE'
     AND OLD."deleted_at" IS NULL
     AND NEW."deleted_at" IS NOT NULL
     AND NOT authorized_finalization
     AND (zuordnung.zugeordnet OR EXISTS (
       SELECT 1
         FROM public."gwg_id_document" gid
        WHERE gid."document_id" = OLD."id"
     ))
  THEN
    RAISE EXCEPTION 'Zugeordneter GwG-Beleg darf nicht ausgeblendet werden; kontrollierte GwG-Vernichtung verwenden.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD."gwg_destruction_requested_at" IS NOT NULL
     AND OLD."gwg_destroyed_at" IS NULL
     AND (
       NEW."gwg_destruction_requested_at" IS DISTINCT FROM OLD."gwg_destruction_requested_at"
       OR NEW."gwg_destruction_requested_by" IS DISTINCT FROM OLD."gwg_destruction_requested_by"
       OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
       OR NEW."client_id" IS DISTINCT FROM OLD."client_id"
       OR NEW."classification" IS DISTINCT FROM OLD."classification"
       OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
       OR NEW."retention_until" IS DISTINCT FROM OLD."retention_until"
       OR NEW."gwg_onboarding_invite_id" IS DISTINCT FROM OLD."gwg_onboarding_invite_id"
       OR (
         (
           NEW."deleted_at" IS DISTINCT FROM OLD."deleted_at"
           OR NEW."gwg_destroyed_at" IS DISTINCT FROM OLD."gwg_destroyed_at"
         )
         AND NOT authorized_finalization
       )
     )
  THEN
    RAISE EXCEPTION 'Vorgemerkter GwG-Vernichtungsclaim ist irreversibel.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD."gwg_destroyed_at" IS NOT NULL
     AND (to_jsonb(NEW) - 'updated_at' - 'folder_id')
         IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at' - 'folder_id')
  THEN
    RAISE EXCEPTION 'Endgültig vernichteter GwG-Beleg ist bis auf Ablageordner und updated_at unveränderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.guard_gwg_id_document_scope_and_claim()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  old_pending UUID;
  old_check_id UUID;
  new_check_id UUID;
  old_document_id UUID;
  new_document_id UUID;
  authorized_document_destruction BOOLEAN := FALSE;
  authorized_check_destruction BOOLEAN := FALSE;
  authorized_document_unlink BOOLEAN := FALSE;
  beleg_vorgemerkt BOOLEAN;
  pruefung RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_check_id := OLD."gwg_check_id";
    old_document_id := OLD."document_id";
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_check_id := NEW."gwg_check_id";
    new_document_id := NEW."document_id";
  END IF;

  -- Verborgene Prüfungen und Belege zählen mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
  SELECT * INTO pruefung FROM app.gwg_check_sperre(old_check_id, new_check_id);
  beleg_vorgemerkt := app.gwg_beleg_vorgemerkt(old_document_id, new_document_id);

  -- Beim Tenant-Cascade koennen Client/Document bereits entfernt sein, waehrend
  -- ein SET-NULL-FK die neue Subject-Referenz am Ausweissnapshot loest. Sobald
  -- der Check keinen noch existierenden Tenant mehr besitzt, ist das keine
  -- fachliche Einzelmutation, sondern ausschliesslich die kontrollierte
  -- Parent-Kaskade. Die normalen FK-Trigger bleiben weiterhin wirksam.
  IF TG_OP <> 'INSERT' AND NOT pruefung.alt_vorhanden AND NOT EXISTS (
    SELECT 1
      FROM public."gwg_check" gc
      JOIN public."tenant" t ON t."id" = gc."tenant_id"
     WHERE gc."id" = old_check_id
  ) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- BEFORE-Trigger laufen vor der FK-Prüfung. Ohne einen eigenen Parent-Lock
  -- könnte ein INSERT den alten, noch nicht vernichteten Zustand lesen, erst
  -- anschließend am FK-KeyShare warten und nach Commit der Vernichtung als
  -- neue Kindzeile in das bereits vernichtete Skelett nachrutschen. Beide
  -- möglichen Parents werden sortiert gelockt, damit auch Reparenting keine
  -- Gegenlock-Reihenfolge erzeugt.
  PERFORM gc."id"
    FROM public."gwg_check" gc
   WHERE gc."id" = old_check_id OR gc."id" = new_check_id
   ORDER BY gc."id"
   FOR SHARE;

  -- Dasselbe gilt für den zweiphasigen Dokument-Claim: Relation und Claim
  -- müssen über denselben Parent-Lock serialisiert werden.
  PERFORM d."id"
    FROM public."document" d
   WHERE d."id" = old_document_id OR d."id" = new_document_id
   ORDER BY d."id"
   FOR SHARE;

  IF TG_OP <> 'INSERT' THEN
    IF old_document_id IS NOT NULL THEN
      SELECT d."id" INTO old_pending
        FROM public."document" d
       WHERE d."id" = old_document_id
          AND d."gwg_destruction_requested_at" IS NOT NULL
          AND d."gwg_destroyed_at" IS NULL;
      IF beleg_vorgemerkt THEN
        old_pending := old_document_id;
      END IF;

      authorized_document_destruction := old_pending IS NOT NULL AND COALESCE((
        current_setting('app.gwg_destroy_document_id', TRUE) = old_pending::TEXT
        AND CURRENT_USER = (
          SELECT pg_get_userbyid(p.proowner)
            FROM pg_catalog.pg_proc p
           WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_document_versions(uuid)')
        )
      ), FALSE);
    END IF;

    authorized_check_destruction := COALESCE((
      current_setting('app.gwg_destroy_check_id', TRUE) = old_check_id::TEXT
      AND CURRENT_USER = (
        SELECT pg_get_userbyid(p.proowner)
          FROM pg_catalog.pg_proc p
         WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_check(uuid)')
      )
    ), FALSE);
  END IF;

  -- Personenbezogene Ausweis-Snapshots bleiben nach einer Verifizierung auch
  -- im Status EXPIRED unveränderlich. Die Dokumentvernichtung darf lediglich
  -- die konkrete Belegrelation lösen; die Checkvernichtung darf den Snapshot
  -- innerhalb ihrer eng begrenzten SECURITY-DEFINER-Funktion anonymisieren.
  authorized_document_unlink :=
    TG_OP = 'UPDATE'
    AND authorized_document_destruction
    AND NEW."document_id" IS NULL
    AND OLD."document_id" = old_pending
    AND NEW."id" IS NOT DISTINCT FROM OLD."id"
    AND NEW."gwg_check_id" IS NOT DISTINCT FROM OLD."gwg_check_id"
    AND NEW."type" IS NOT DISTINCT FROM OLD."type"
    AND NEW."owner_name" IS NOT DISTINCT FROM OLD."owner_name"
    AND NEW."number" IS NOT DISTINCT FROM OLD."number"
    AND NEW."issued_by" IS NOT DISTINCT FROM OLD."issued_by"
    AND NEW."issue_date" IS NOT DISTINCT FROM OLD."issue_date"
    AND NEW."expiry_date" IS NOT DISTINCT FROM OLD."expiry_date"
    AND NEW."verified_at" IS NOT DISTINCT FROM OLD."verified_at"
    AND NEW."notes" IS NOT DISTINCT FROM OLD."notes"
    AND NEW."created_at" IS NOT DISTINCT FROM OLD."created_at";

  IF (pruefung.festgeschrieben OR EXISTS (
    SELECT 1 FROM public."gwg_check" gc
     WHERE gc."id" IN (old_check_id, new_check_id)
       AND EXISTS (SELECT 1 FROM public."tenant" t WHERE t."id" = gc."tenant_id")
       AND (
         gc."verified_at" IS NOT NULL
         OR gc."status" = 'VERIFIED'
         OR gc."destroyed_at" IS NOT NULL
       )
  )) AND NOT authorized_check_destruction AND NOT authorized_document_unlink THEN
    RAISE EXCEPTION 'Verifizierter GwG-Ausweis-Snapshot ist unveränderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP <> 'DELETE' AND NEW."document_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM public."document" d
      JOIN public."gwg_check" gc ON gc."id" = NEW."gwg_check_id"
     WHERE d."id" = NEW."document_id"
       AND d."tenant_id" = gc."tenant_id"
       AND d."client_id" = gc."client_id"
       AND d."classification" = 'GWG_EVIDENCE'
       AND d."deleted_at" IS NULL
       AND d."gwg_destruction_requested_at" IS NULL
       AND d."gwg_destroyed_at" IS NULL
  ) THEN
    RAISE EXCEPTION 'GwG-ID-Dokument braucht einen verfügbaren GWG_EVIDENCE-Beleg aus demselben Tenant/Mandanten.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF TG_OP <> 'INSERT' AND old_pending IS NOT NULL THEN
    IF NOT authorized_document_destruction THEN
      RAISE EXCEPTION 'GwG-Nachweis ist zur Vernichtung vorgemerkt; Verknüpfung ist eingefroren.'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' AND NEW."document_id" IS NOT NULL AND EXISTS (
    SELECT 1 FROM public."document" d
     WHERE d."id" = NEW."document_id"
       AND d."gwg_destruction_requested_at" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'GwG-Nachweis ist zur Vernichtung vorgemerkt; neue Verknüpfung ist unzulässig.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION app.guard_gwg_id_document_subject_and_set()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  check_client UUID;
  check_kind public."client_kind";
  subject_name TEXT;
  old_subject_count INTEGER := 0;
  new_subject_count INTEGER;
  locked_set UUID;
  authorized_check_destruction BOOLEAN := FALSE;
  assigns BOOLEAN := TRUE;
  confirms BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    old_subject_count := num_nonnulls(
      OLD."natural_client_subject_id",
      OLD."beneficial_owner_subject_id",
      OLD."representative_subject_id"
    );
  END IF;

  new_subject_count := num_nonnulls(
    NEW."natural_client_subject_id",
    NEW."beneficial_owner_subject_id",
    NEW."representative_subject_id"
  );

  -- FK-SET-NULL (Berechtigten-/Vertreterentfernung, auch im Tenant-Cascade)
  -- darf niemals eine alte Bestaetigung an einer nun referenzlosen Zeile
  -- stehen lassen. Das geschieht vor Parent-Lookups, weil diese waehrend einer
  -- Kaskade bereits leer sein koennen.
  IF TG_OP = 'UPDATE'
     AND old_subject_count = 1
     AND new_subject_count = 0
     AND NEW."identity_assignment_confirmed_at"
         IS NOT DISTINCT FROM OLD."identity_assignment_confirmed_at"
     AND NEW."identity_assignment_confirmed_by"
         IS NOT DISTINCT FROM OLD."identity_assignment_confirmed_by"
  THEN
    NEW."identity_assignment_confirmed_at" := NULL;
    NEW."identity_assignment_confirmed_by" := NULL;
  END IF;

  -- document_set_id ist eine globale UUID. Die Advisory-Locks schliessen die
  -- Write-Skew-Luecke des spaeteren deferred Consistency-Triggers.
  FOR locked_set IN
    SELECT DISTINCT candidate
      FROM UNNEST(ARRAY[
        CASE WHEN TG_OP = 'UPDATE' THEN OLD."document_set_id" ELSE NULL END,
        NEW."document_set_id"
      ]::UUID[]) AS sets(candidate)
     WHERE candidate IS NOT NULL
     ORDER BY candidate
  LOOP
    PERFORM pg_advisory_xact_lock(
      hashtextextended('gwg-document-set:' || locked_set::TEXT, 0)
    );
  END LOOP;

  -- Die Check-Zeile wird vor allen Scope-Lookups gesperrt. Der bereits
  -- vorhandene Claim-Guard verwendet denselben Parent-Lock.
  PERFORM gc."id"
    FROM public."gwg_check" gc
   WHERE gc."id" = NEW."gwg_check_id"
   FOR SHARE;

  SELECT gc."client_id", c."kind"
    INTO check_client, check_kind
    FROM public."gwg_check" gc
    JOIN public."client" c ON c."id" = gc."client_id"
   WHERE gc."id" = NEW."gwg_check_id";

  -- Beim Tenant-Hard-Delete koennen ON-DELETE-Aktionen des Dokument-FKs eine
  -- ID-Zeile kurz anfassen, nachdem ihr Check bereits kaskadiert wurde. Die
  -- Zeile selbst wird in demselben Statement ueber den Check-FK geloescht.
  -- Eine nur verborgene Pruefung ist kein solcher Fall.
  IF check_client IS NULL
     AND TG_OP = 'UPDATE'
     AND NEW."gwg_check_id" IS NOT DISTINCT FROM OLD."gwg_check_id"
     AND NOT (SELECT pruefung.alt_vorhanden FROM app.gwg_check_sperre(OLD."gwg_check_id", NULL) pruefung)
  THEN
    RETURN NEW;
  END IF;

  IF check_client IS NULL THEN
    RAISE EXCEPTION 'GwG-Ausweisdokument verweist auf keine gueltige Pruefung.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    authorized_check_destruction := COALESCE((
      current_setting('app.gwg_destroy_check_id', TRUE) = OLD."gwg_check_id"::TEXT
      AND CURRENT_USER = (
        SELECT pg_get_userbyid(p.proowner)
          FROM pg_catalog.pg_proc p
         WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_check(uuid)')
      )
    ), FALSE);

    -- Die kontrollierte Check-Vernichtung anonymisiert owner_name. Dabei
    -- werden auch Natural-Client-Refs geloest; Random-Set-IDs duerfen bleiben.
    IF authorized_check_destruction AND NEW."owner_name" = 'VERNICHTET' THEN
      NEW."natural_client_subject_id" := NULL;
      NEW."beneficial_owner_subject_id" := NULL;
      NEW."representative_subject_id" := NULL;
      NEW."identity_assignment_confirmed_at" := NULL;
      NEW."identity_assignment_confirmed_by" := NULL;
      new_subject_count := 0;
    END IF;

    -- Eine bereits bestaetigte Zeile darf nicht mit derselben Bestaetigung an
    -- eine andere Person umgehaengt werden.
    IF ROW(
         NEW."natural_client_subject_id",
         NEW."beneficial_owner_subject_id",
         NEW."representative_subject_id"
       ) IS DISTINCT FROM ROW(
         OLD."natural_client_subject_id",
         OLD."beneficial_owner_subject_id",
         OLD."representative_subject_id"
       )
       AND NEW."identity_assignment_confirmed_at" IS NOT NULL
       AND NEW."identity_assignment_confirmed_at"
           IS NOT DISTINCT FROM OLD."identity_assignment_confirmed_at"
    THEN
      RAISE EXCEPTION 'Eine geaenderte Identitaetszuordnung muss neu bestaetigt werden.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Geprueft wird, was dieser Vorgang zuordnet oder bestaetigt. Eine bestehende Zuordnung und
  -- Bestaetigung bleibt richtig, auch wenn der Mandant spaeter anders heisst oder keine
  -- natuerliche Person mehr ist. Sonst liesse sich sein Ausweis nicht mehr vernichten.
  IF TG_OP = 'UPDATE' THEN
    assigns := ROW(
      NEW."gwg_check_id",
      NEW."natural_client_subject_id",
      NEW."beneficial_owner_subject_id",
      NEW."representative_subject_id"
    ) IS DISTINCT FROM ROW(
      OLD."gwg_check_id",
      OLD."natural_client_subject_id",
      OLD."beneficial_owner_subject_id",
      OLD."representative_subject_id"
    );
  END IF;
  confirms := NEW."identity_assignment_confirmed_at" IS NOT NULL;
  IF confirms AND NOT assigns THEN
    confirms := ROW(
      NEW."owner_name",
      NEW."identity_assignment_confirmed_at",
      NEW."identity_assignment_confirmed_by"
    ) IS DISTINCT FROM ROW(
      OLD."owner_name",
      OLD."identity_assignment_confirmed_at",
      OLD."identity_assignment_confirmed_by"
    );
  END IF;
  IF NOT (assigns OR confirms) THEN
    RETURN NEW;
  END IF;

  IF NEW."natural_client_subject_id" IS NOT NULL THEN
    IF NEW."natural_client_subject_id" IS DISTINCT FROM check_client
       OR check_kind <> 'NATPERS'
    THEN
      RAISE EXCEPTION 'Natural-Client-Subject gehoert nicht als natuerliche Person zu dieser GwG-Pruefung.'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    SELECT c."name" INTO subject_name
      FROM public."client" c
     WHERE c."id" = NEW."natural_client_subject_id";
  ELSIF NEW."beneficial_owner_subject_id" IS NOT NULL THEN
    SELECT bo."full_name" INTO subject_name
      FROM public."gwg_beneficial_owner" bo
     WHERE bo."id" = NEW."beneficial_owner_subject_id"
       AND bo."gwg_check_id" = NEW."gwg_check_id";
    IF subject_name IS NULL THEN
      RAISE EXCEPTION 'Wirtschaftlich-Berechtigten-Subject gehoert nicht zu dieser GwG-Pruefung.'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF NEW."representative_subject_id" IS NOT NULL THEN
    SELECT rep."full_name" INTO subject_name
      FROM public."gwg_representative" rep
     WHERE rep."id" = NEW."representative_subject_id"
       AND rep."gwg_check_id" = NEW."gwg_check_id";
    IF subject_name IS NULL THEN
      RAISE EXCEPTION 'Vertreter-Subject gehoert nicht zu dieser GwG-Pruefung.'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;

  -- Bei der expliziten Bestaetigung muss auch der Anzeigesnapshot zur aktuell
  -- referenzierten Person passen.
  -- Verglichen wird wie cleanName in der Anwendung: Kopierte geschuetzte Leerzeichen und
  -- zerlegte Umlaute unterscheiden keine Personen.
  IF confirms
     AND LOWER(BTRIM(regexp_replace(
           normalize(NEW."owner_name", NFKC), '[\s\u1680\u2028\u2029\ufeff]+', ' ', 'g')))
         IS DISTINCT FROM
         LOWER(BTRIM(regexp_replace(
           normalize(subject_name, NFKC), '[\s\u1680\u2028\u2029\ufeff]+', ' ', 'g')))
  THEN
    RAISE EXCEPTION 'owner_name passt nicht zum bestaetigten Identitaets-Subject.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.guard_gwg_invite_check_scope_and_claim()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  old_check_id UUID;
  new_check_id UUID;
  authorized_revision_cutover BOOLEAN := FALSE;
  pruefung RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_check_id := OLD."gwg_check_id";
  END IF;
  new_check_id := NEW."gwg_check_id";

  -- FK-KeyShare kommt erst nach BEFORE-Triggern. Den Check deshalb hier
  -- selbst sperren und destroyed_at nach einem etwaigen Warten neu lesen.
  -- Verborgene Prüfungen und Belege zählen mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
  SELECT * INTO pruefung FROM app.gwg_check_sperre(old_check_id, new_check_id);
  PERFORM gc."id"
    FROM public."gwg_check" gc
   WHERE gc."id" = old_check_id OR gc."id" = new_check_id
   ORDER BY gc."id"
   FOR SHARE;

  IF NEW."gwg_check_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."gwg_check" gc
     WHERE gc."id" = NEW."gwg_check_id"
       AND gc."tenant_id" = NEW."tenant_id"
       AND gc."client_id" = NEW."client_id"
  ) THEN
    RAISE EXCEPTION 'GwG-Check gehoert nicht zu Tenant und Mandant der Einladung.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NEW."gwg_check_id" IS NOT NULL
     AND (TG_OP = 'INSERT' OR new_check_id IS DISTINCT FROM old_check_id)
     AND EXISTS (
       SELECT 1 FROM public."gwg_check" gc
        WHERE gc."id" = new_check_id
          AND gc."destroyed_at" IS NOT NULL
     )
  THEN
    RAISE EXCEPTION 'Invite darf keinem vernichteten GwG-Check neu zugeordnet werden.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    authorized_revision_cutover := COALESCE((
      current_setting('app.gwg_invite_revision_cutover_id', TRUE) = OLD."id"::TEXT
      AND CURRENT_USER = (
        SELECT pg_get_userbyid(p.proowner)
          FROM pg_catalog.pg_proc p
         WHERE p.oid = pg_catalog.to_regprocedure(
           'app.cancel_legacy_gwg_invites_for_revision_cutover()'
         )
      )
      AND OLD."status" IN ('PENDING', 'STARTED')
      AND NEW."status" = 'CANCELLED'
      AND NEW."cancelled_at" IS NOT DISTINCT FROM
          COALESCE(OLD."cancelled_at", CURRENT_TIMESTAMP::TIMESTAMP(3))
      AND NEW."cancelled_by_staff" IS NULL
      AND NEW."token_hash" = ''
      AND (to_jsonb(NEW)
           - 'status' - 'cancelled_at' - 'cancelled_by_staff' - 'token_hash')
          IS NOT DISTINCT FROM
          (to_jsonb(OLD)
           - 'status' - 'cancelled_at' - 'cancelled_by_staff' - 'token_hash')
    ), FALSE);
  END IF;

  IF TG_OP = 'UPDATE' AND (app.gwg_einladung_vorgemerkt(OLD."id") OR EXISTS (
    SELECT 1 FROM public."document" d
     WHERE d."gwg_onboarding_invite_id" = OLD."id"
       AND d."gwg_destruction_requested_at" IS NOT NULL
       AND d."gwg_destroyed_at" IS NULL
  )) AND (
    NEW."status" IS DISTINCT FROM OLD."status"
    OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at"
    OR NEW."gwg_check_id" IS DISTINCT FROM OLD."gwg_check_id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."client_id" IS DISTINCT FROM OLD."client_id"
  ) AND NOT authorized_revision_cutover THEN
    RAISE EXCEPTION 'GwG-Invite ist durch einen Vernichtungsclaim eingefroren.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD."gwg_check_id" IS NOT NULL
     AND (pruefung.alt_vernichtet OR EXISTS (
       SELECT 1 FROM public."gwg_check" gc
        WHERE gc."id" = OLD."gwg_check_id"
          AND gc."destroyed_at" IS NOT NULL
     ))
     AND (to_jsonb(NEW) - 'updated_at')
         IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at')
  THEN
    RAISE EXCEPTION 'Invite eines vernichteten GwG-Checks ist bis auf updated_at unveraenderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.protect_verified_gwg_beneficial_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  old_check_id UUID;
  new_check_id UUID;
  authorized_check_destruction BOOLEAN := FALSE;
  verborgen_festgeschrieben BOOLEAN;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_check_id := OLD."gwg_check_id";
    authorized_check_destruction := COALESCE((
      current_setting('app.gwg_destroy_check_id', TRUE) = old_check_id::TEXT
      AND CURRENT_USER = (
        SELECT pg_get_userbyid(p.proowner)
          FROM pg_catalog.pg_proc p
         WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_check(uuid)')
      )
    ), FALSE);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_check_id := NEW."gwg_check_id";
  END IF;

  -- Parent vor der Zustandsprüfung sperren. Sonst kann ein Child-INSERT den
  -- BEFORE-Trigger passieren, am nachgelagerten FK warten und erst nach der
  -- Vernichtung committen.
  -- Verborgene Prüfungen zählen mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
  SELECT pruefung.festgeschrieben INTO verborgen_festgeschrieben
    FROM app.gwg_check_sperre(old_check_id, new_check_id) pruefung;
  PERFORM gc."id"
    FROM public."gwg_check" gc
   WHERE gc."id" = old_check_id OR gc."id" = new_check_id
   ORDER BY gc."id"
   FOR SHARE;

  IF (verborgen_festgeschrieben OR EXISTS (
    SELECT 1 FROM public."gwg_check" gc
     WHERE gc."id" IN (old_check_id, new_check_id)
       AND EXISTS (SELECT 1 FROM public."tenant" t WHERE t."id" = gc."tenant_id")
       AND (
         gc."verified_at" IS NOT NULL
         OR gc."status" = 'VERIFIED'
         OR gc."destroyed_at" IS NOT NULL
       )
  )) AND NOT authorized_check_destruction THEN
    RAISE EXCEPTION 'Einmal verifizierter GwG-Berechtigten-Snapshot ist unveränderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION app.protect_verified_gwg_representative()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  old_check_id UUID;
  new_check_id UUID;
  new_check_kind public."client_kind";
  authorized_check_destruction BOOLEAN := FALSE;
  verborgen_festgeschrieben BOOLEAN;
  only_releases_references BOOLEAN := FALSE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_check_id := OLD."gwg_check_id";
    authorized_check_destruction := COALESCE((
      current_setting('app.gwg_destroy_check_id', TRUE) = old_check_id::TEXT
      AND CURRENT_USER = (
        SELECT pg_get_userbyid(p.proowner)
          FROM pg_catalog.pg_proc p
         WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_check(uuid)')
      )
    ), FALSE);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_check_id := NEW."gwg_check_id";
  END IF;

  -- Verborgene Prüfungen zählen mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
  SELECT pruefung.festgeschrieben INTO verborgen_festgeschrieben
    FROM app.gwg_check_sperre(old_check_id, new_check_id) pruefung;
  PERFORM gc."id"
    FROM public."gwg_check" gc
   WHERE gc."id" = old_check_id OR gc."id" = new_check_id
   ORDER BY gc."id"
   FOR SHARE;

  IF (verborgen_festgeschrieben OR EXISTS (
    SELECT 1
      FROM public."gwg_check" gc
     WHERE gc."id" IN (old_check_id, new_check_id)
       AND EXISTS (
         SELECT 1 FROM public."tenant" t WHERE t."id" = gc."tenant_id"
       )
       AND (
         gc."verified_at" IS NOT NULL
         OR gc."status" = 'VERIFIED'
         OR gc."destroyed_at" IS NOT NULL
       )
  )) AND NOT authorized_check_destruction THEN
    RAISE EXCEPTION 'Einmal verifizierter GwG-Vertreter-Snapshot ist unveraenderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- Ein geloeschter wirtschaftlich Berechtigter oder Personenanker setzt nur seinen
  -- Verweis zurueck. Das ordnet niemanden zu und gilt fuer jede Mandantenart.
  IF TG_OP = 'UPDATE' THEN
    only_releases_references :=
      (NEW."linked_beneficial_owner_id" IS NULL
        OR NEW."linked_beneficial_owner_id" = OLD."linked_beneficial_owner_id")
      AND (NEW."person_anchor_id" IS NULL OR NEW."person_anchor_id" = OLD."person_anchor_id")
      AND to_jsonb(NEW) - ARRAY['linked_beneficial_owner_id', 'person_anchor_id']
        = to_jsonb(OLD) - ARRAY['linked_beneficial_owner_id', 'person_anchor_id'];
  END IF;

  IF TG_OP <> 'DELETE' AND NOT COALESCE(only_releases_references, FALSE) THEN
    SELECT c."kind" INTO new_check_kind
      FROM public."gwg_check" gc
      JOIN public."client" c ON c."id" = gc."client_id"
     WHERE gc."id" = NEW."gwg_check_id";
    IF new_check_kind IS NULL THEN
      RAISE EXCEPTION 'GwG-Vertreter verweist auf keine gueltige Pruefung.'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF new_check_kind NOT IN ('JURPERS', 'PERSGES') THEN
      RAISE EXCEPTION 'Vertreter-Subjects sind nur fuer juristische Personen und Personengesellschaften zulaessig.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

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
 OR EXISTS(SELECT 1 FROM gwg_check newer WHERE newer.client_id=g.client_id AND newer.tenant_id=g.tenant_id AND (newer.created_at,newer.id)>(g.created_at,g.id))
 -- Eine verborgene neuere Prüfung zählt mit.
 OR app.gwg_check_ueberholt(g.id) THEN RAISE EXCEPTION 'latest open draft check required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM mandate_structure_version WHERE id=NEW.structure_version_id AND tenant_id=NEW.tenant_id AND client_id=NEW.client_id AND content_hash=NEW.structure_hash)
 OR NOT EXISTS(SELECT 1 FROM staff_user WHERE id=NEW.created_by AND tenant_id=NEW.tenant_id AND active) OR NEW.destroyed_at IS NOT NULL OR NEW.note IS NULL OR length(trim(NEW.note))<10 THEN RAISE EXCEPTION 'invalid bound structure version'; END IF;
 -- Verborgene Übernahmen zählen mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
 SELECT greatest(coalesce(max(revision),0),app.gwg_structure_binding_revision(NEW.gwg_check_id)) INTO latest_revision FROM gwg_structure_binding WHERE gwg_check_id=NEW.gwg_check_id;
 IF NEW.revision<>latest_revision+1 THEN RAISE EXCEPTION 'stale structure binding revision'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.gwg_check_has_confirmed_identity(p_check_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public."gwg_check" gc
      JOIN public."client" c ON c."id" = gc."client_id"
      JOIN public."gwg_id_document" gid ON gid."gwg_check_id" = gc."id"
     WHERE gc."id" = p_check_id
       AND gc."destroyed_at" IS NULL
       AND gid."superseded_at" IS NULL
       AND gid."type" IN ('PERSONALAUSWEIS', 'REISEPASS')
       AND gid."document_set_id" IS NOT NULL
       AND gid."identity_assignment_confirmed_at" IS NOT NULL
       AND gid."identity_assignment_confirmed_by" IS NOT NULL
       AND gid."verified_at" IS NOT NULL
       AND NULLIF(BTRIM(gid."number"), '') IS NOT NULL
       AND NULLIF(BTRIM(gid."issued_by"), '') IS NOT NULL
       AND gid."issue_date" IS NOT NULL
       AND gid."expiry_date" IS NOT NULL
       AND gid."expiry_date" >= (now() AT TIME ZONE 'Europe/Berlin')::date
       AND (
         (
           c."kind" = 'NATPERS'
           AND gid."natural_client_subject_id" = gc."client_id"
           AND gid."beneficial_owner_subject_id" IS NULL
           AND gid."representative_subject_id" IS NULL
         )
         OR (
           c."kind" IN ('JURPERS', 'PERSGES')
           AND gid."natural_client_subject_id" IS NULL
           AND EXISTS (
             SELECT 1
               FROM public."gwg_representative" rep
              WHERE rep."gwg_check_id" = gid."gwg_check_id"
                AND (
                  rep."id" = gid."representative_subject_id"
                  OR rep."linked_beneficial_owner_id" = gid."beneficial_owner_subject_id"
                )
           )
         )
       )
       -- Eine verborgene Ausweisseite der Pruefung oder des Satzes laesst sich nicht vergleichen.
       AND app.gwg_ausweisseiten(gc."id", gid."document_set_id") <= (
         SELECT COUNT(*)
           FROM public."gwg_id_document" seite
          WHERE seite."gwg_check_id" = gc."id"
             OR seite."document_set_id" = gid."document_set_id"
       )
       AND NOT EXISTS (
         SELECT 1
           FROM public."gwg_id_document" member
           LEFT JOIN public."document" evidence
             ON evidence."id" = member."document_id"
          WHERE member."document_set_id" = gid."document_set_id"
            AND (
              member."gwg_check_id" IS DISTINCT FROM gid."gwg_check_id"
              OR member."type" IS DISTINCT FROM gid."type"
              OR member."owner_name" IS DISTINCT FROM gid."owner_name"
              OR member."natural_client_subject_id"
                   IS DISTINCT FROM gid."natural_client_subject_id"
              OR member."beneficial_owner_subject_id"
                   IS DISTINCT FROM gid."beneficial_owner_subject_id"
              OR member."representative_subject_id"
                   IS DISTINCT FROM gid."representative_subject_id"
              OR member."number" IS DISTINCT FROM gid."number"
              OR member."issued_by" IS DISTINCT FROM gid."issued_by"
              OR member."issue_date" IS DISTINCT FROM gid."issue_date"
              OR member."expiry_date" IS DISTINCT FROM gid."expiry_date"
              OR member."verified_at" IS DISTINCT FROM gid."verified_at"
              OR member."identity_assignment_confirmed_at"
                   IS DISTINCT FROM gid."identity_assignment_confirmed_at"
              OR member."identity_assignment_confirmed_by"
                   IS DISTINCT FROM gid."identity_assignment_confirmed_by"
              OR member."document_id" IS NULL
              OR member."identity_assignment_confirmed_at" IS NULL
              OR member."identity_assignment_confirmed_by" IS NULL
              OR member."verified_at" IS NULL
              OR NULLIF(BTRIM(member."number"), '') IS NULL
              OR NULLIF(BTRIM(member."issued_by"), '') IS NULL
              OR member."issue_date" IS NULL
              OR member."expiry_date" IS NULL
              OR member."expiry_date" < (now() AT TIME ZONE 'Europe/Berlin')::date
              OR evidence."id" IS NULL
              OR evidence."tenant_id" IS DISTINCT FROM gc."tenant_id"
              OR evidence."client_id" IS DISTINCT FROM gc."client_id"
              OR evidence."classification" IS DISTINCT FROM 'GWG_EVIDENCE'
              OR NOT EXISTS (
                SELECT 1
                  FROM public."document_version" current_version
                 WHERE current_version."document_id" = member."document_id"
                   AND current_version."scan_status" = 'CLEAN'
                   AND current_version."scan_completed_at" IS NOT NULL
                   AND NOT EXISTS (
                     SELECT 1
                       FROM public."document_version" newer_version
                      WHERE newer_version."document_id" = current_version."document_id"
                        AND newer_version."version_no" > current_version."version_no"
                   )
              )
              OR evidence."deleted_at" IS NOT NULL
              OR evidence."gwg_destruction_requested_at" IS NOT NULL
              OR evidence."gwg_destroyed_at" IS NOT NULL
            )
       )
       AND (
         gc."status" = 'VERIFIED'
         OR (
           (
             SELECT COUNT(*)
               FROM public."gwg_id_document" member
              WHERE member."document_set_id" = gid."document_set_id"
           ) <= 2
           AND NOT EXISTS (
             SELECT 1
               FROM public."gwg_id_document" active
               LEFT JOIN public."gwg_representative" linked
                 ON linked."gwg_check_id" = active."gwg_check_id"
                AND linked."linked_beneficial_owner_id" = active."beneficial_owner_subject_id"
              WHERE active."gwg_check_id" = gc."id"
                AND active."superseded_at" IS NULL
                AND active."type" IN ('PERSONALAUSWEIS', 'REISEPASS')
                AND num_nonnulls(
                      active."natural_client_subject_id",
                      active."beneficial_owner_subject_id",
                      active."representative_subject_id"
                    ) = 1
              GROUP BY COALESCE(
                         active."natural_client_subject_id",
                         active."representative_subject_id",
                         linked."id",
                         active."beneficial_owner_subject_id"
                       )
             HAVING COUNT(DISTINCT active."document_set_id") > 1
           )
         )
       )
  );
$function$;

CREATE OR REPLACE FUNCTION app.freeze_gwg_claim_references()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'client' THEN
    IF (
      NEW."mandate_ended_at" IS DISTINCT FROM OLD."mandate_ended_at"
      OR (OLD."allow_active" = FALSE AND NEW."allow_active" = TRUE)
    ) AND EXISTS (
      SELECT 1 FROM public."document" d
       WHERE d."client_id" = OLD."id"
         AND d."gwg_destruction_requested_at" IS NOT NULL
         AND d."gwg_destroyed_at" IS NULL
    ) THEN
      RAISE EXCEPTION 'Mandant ist durch einen laufenden GwG-Vernichtungsclaim eingefroren.'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'gwg_check' THEN
    IF (
      NEW."client_id" IS DISTINCT FROM OLD."client_id"
      OR NEW."destroyed_at" IS DISTINCT FROM OLD."destroyed_at"
      OR (
        NEW."status" IS DISTINCT FROM OLD."status"
        AND NOT (OLD."status" = 'VERIFIED' AND NEW."status" = 'EXPIRED')
      )
      OR NEW."verified_at" IS DISTINCT FROM OLD."verified_at"
    ) AND EXISTS (
      SELECT 1 FROM public."document" d
       WHERE d."gwg_destruction_requested_at" IS NOT NULL
         AND d."gwg_destroyed_at" IS NULL
         AND (
           d."gwg_onboarding_invite_id" IN (
             SELECT inv."id" FROM public."gwg_onboarding_invite" inv
              WHERE inv."gwg_check_id" = OLD."id"
           )
           OR d."id" IN (
             SELECT gid."document_id" FROM public."gwg_id_document" gid
              WHERE gid."gwg_check_id" = OLD."id" AND gid."document_id" IS NOT NULL
           )
         )
    ) THEN
      RAISE EXCEPTION 'GwG-Check ist durch einen laufenden Vernichtungsclaim eingefroren.'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION app.freeze_gwg_claim_references() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.enforce_gwg_document_set_consistency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Deferred Trigger müssen den finalen Zeilenzustand erneut lesen: NEW ist der Stand des
  -- auslösenden UPDATE, dieselbe Transaktion kann die Zeile danach noch geändert haben.
  IF (
    SELECT COUNT(*)
      FROM (
        SELECT DISTINCT
               entry."gwg_check_id",
               entry."type",
               entry."owner_name",
               entry."natural_client_subject_id",
               entry."beneficial_owner_subject_id",
               entry."representative_subject_id",
               entry."number",
               entry."issued_by",
               entry."issue_date",
               entry."expiry_date",
               entry."verified_at",
               entry."identity_assignment_confirmed_at",
               entry."identity_assignment_confirmed_by"
          FROM public."gwg_id_document" entry
          JOIN public."gwg_check" gc ON gc."id" = entry."gwg_check_id"
         WHERE entry."document_set_id" = NEW."document_set_id"
           AND gc."tenant_id" = COALESCE(app.current_tenant_id(), gc."tenant_id")
      ) AS variants
  ) > 1 THEN
    RAISE EXCEPTION 'Ein GwG-Dokumentset muss Check, Typ, Person und alle Ausweisdaten einheitlich abbilden.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION app.enforce_gwg_document_set_consistency() FROM PUBLIC;

COMMIT;
