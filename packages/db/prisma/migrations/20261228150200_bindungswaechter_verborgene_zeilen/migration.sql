-- FIBU-NACHWEIS-001, TCMS-NACHWEIS-001, CLIENT-OFFBOARDING-001, GWG-RETENTION-DESTRUCTION-001,
-- ACCESS-TENANT-RLS-001
-- Ein Dokument mit Bindung an fibu, an das Tax-CMS oder an eine Übergabe bleibt unverändert. Die
-- Wächter suchten die Bindung mit den Rechten des Aufrufers und ließen die Änderung zu, wenn sie
-- ihm verborgen ist. Ebenso fiel die Aufbewahrung eines GwG-Belegs mit Verweis des Tax-CMS zu
-- kurz aus, wenn der Mandant mit seinem Mandatsende verborgen ist.
--
-- Sie laufen jetzt mit Eigentümerrecht, begrenzt auf die eigene Kanzlei. guard_mandate_release
-- behält das Aufruferrecht, denn freigeben darf nur, wer das Dokument sieht; allein die Frage
-- nach der abgeschlossenen Übergabe beantwortet eine Funktion mit Eigentümerrecht. Eine Übergabe
-- ohne lesbaren Empfänger lehnt der Wächter ab.
--
-- Ob ein Dokument eine steuerliche Unterlage ist, beantwortet jetzt eine Funktion für Tax-CMS und
-- fibu. Bisher galt die Steuerfrist eines früher an fibu gebundenen GwG-Belegs nirgends.
--
-- Aufwand beim Deploy: legt Funktionen an und ersetzt welche; angehoben wird das
-- Aufbewahrungsende der GwG-Belege mit Bindung an fibu. Der bisherige Stand der Anwendung läuft
-- unverändert weiter.
BEGIN;

CREATE FUNCTION app.steuerliche_unterlage(p_document_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- Als Nachweis im Tax-CMS verknüpft oder an fibu gebunden, auch nach der Freigabe. Danach
  -- richten sich Aufbewahrungsende, Schutz des Anlagedatums, Vernichtung und Object-Lock.
  SELECT EXISTS (SELECT 1 FROM public.tcms_document_reference r WHERE r.document_id = p_document_id)
      OR EXISTS (SELECT 1 FROM public.fibu_document_reference r WHERE r.document_id = p_document_id)
$function$;
REVOKE ALL ON FUNCTION app.steuerliche_unterlage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.steuerliche_unterlage(uuid) TO taxtronik_app, taxtronik_owner;

CREATE FUNCTION app.uebergabe_abgeschlossen(p_offboarding uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Nur für Trigger: Direkt aufgerufen sperrt und verrät die Funktion nichts.
  IF pg_trigger_depth() = 0 THEN RETURN FALSE; END IF;

  PERFORM o.id
     FROM public.mandate_offboarding o
    WHERE o.id = p_offboarding
      AND o.tenant_id = app.current_tenant_id()
      FOR UPDATE;

  RETURN EXISTS (
    SELECT 1
      FROM public.mandate_offboarding o
     WHERE o.id = p_offboarding
       AND o.tenant_id = app.current_tenant_id()
       AND o.completed_at IS NOT NULL
  );
END;
$function$;
REVOKE ALL ON FUNCTION app.uebergabe_abgeschlossen(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.uebergabe_abgeschlossen(uuid) TO taxtronik_app, taxtronik_owner;

CREATE OR REPLACE FUNCTION app.guard_mandate_release()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
DECLARE run RECORD; d RECORD; abgeschlossen BOOLEAN;
BEGIN
 IF TG_OP='UPDATE' AND pg_trigger_depth()>1 AND NEW.document_version_id IS NULL AND OLD.document_version_id IS NOT NULL AND (to_jsonb(NEW)-'document_version_id')=(to_jsonb(OLD)-'document_version_id') THEN RETURN NEW; END IF;
 -- Eine verborgene Übergabe zählt mit; ohne Mandantenkontext (Wartung) sind alle Zeilen sichtbar.
 abgeschlossen := app.uebergabe_abgeschlossen(CASE WHEN TG_OP='DELETE' THEN OLD.offboarding_id ELSE NEW.offboarding_id END);
 SELECT * INTO run FROM mandate_offboarding WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.offboarding_id ELSE NEW.offboarding_id END FOR UPDATE;
 IF abgeschlossen OR run.completed_at IS NOT NULL THEN RAISE EXCEPTION 'completed handover is immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NEW.approved_by IS DISTINCT FROM app.current_actor_id() OR NEW.approved_at IS NULL OR COALESCE(length(run.recipient),0)<10 OR NOT EXISTS(SELECT 1 FROM staff_user s JOIN staff_role r ON r.staff_user_id=s.id WHERE s.id=NEW.approved_by AND s.tenant_id=NEW.tenant_id AND s.active AND r.role IN('ADMIN','PARTNER')) THEN RAISE EXCEPTION 'explicit staff release required'; END IF;
 SELECT doc.* INTO d FROM document_version v JOIN document doc ON doc.id=v.document_id WHERE v.id=NEW.document_version_id AND v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL;
 IF d.id IS NULL OR d.deleted_at IS NOT NULL OR d.gwg_destroyed_at IS NOT NULL OR d.gwg_destruction_requested_at IS NOT NULL THEN RAISE EXCEPTION 'release document unavailable'; END IF;
 IF (d.classification IN('GWG_EVIDENCE','PERSONNEL','STAFF_PRIVATE') OR (to_jsonb(d)->>'requires_payroll_access')='true') AND NOT NEW.sensitive_approved THEN RAISE EXCEPTION 'additional sensitive release required'; END IF;
 IF (d.classification='PERSONNEL' OR (to_jsonb(d)->>'requires_payroll_access')='true') AND NOT app.expansion_staff_permission(NEW.tenant_id,NEW.approved_by,'PAYROLL_MANAGE') THEN RAISE EXCEPTION 'payroll access required'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app.guard_fibu_referenced_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001: Ein Dokument, auf das eine offene Bindung an fibu
  -- zeigt (fibu führt Dokument, Version und SHA-256 als Referenz), wird auf
  -- keinem Pfad still gelöscht (Soft-Delete). Rückfallebene für jeden Pfad.
  IF EXISTS (
    SELECT 1
      FROM public.fibu_document_reference r
     WHERE r.document_id = OLD.id
       AND r.tenant_id = OLD.tenant_id
       AND r.released_at IS NULL
  ) THEN
    RAISE EXCEPTION 'document: in fibu verknüpft, Löschen gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION app.guard_fibu_referenced_document() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.guard_fibu_referenced_document_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001: Ein Dokument mit offener Bindung an fibu bleibt in dem
  -- Rahmen, in dem es gebunden werden durfte (app.guard_fibu_document_reference):
  -- keine GwG-, Personal- oder private Mitarbeiterunterlage, kein Lohnbezug,
  -- kein Onboarding- oder Formularbezug, und bei seinem Mandanten und Tenant.
  -- Sonst liefe die Referenz in fibu etwa in die GwG-Pflichtvernichtung oder
  -- zeigte still auf ein Dokument eines anderen Mandanten. Gesperrt für jede
  -- Rolle (WHEN des Triggers: nur Wechsel in einen solchen Rahmen).
  IF EXISTS (
    SELECT 1
      FROM public.fibu_document_reference r
     WHERE r.document_id = OLD.id
       AND r.tenant_id = OLD.tenant_id
       AND r.released_at IS NULL
  ) THEN
    IF NEW.client_id IS DISTINCT FROM OLD.client_id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
      RAISE EXCEPTION 'document: in fibu verknüpft, Mandantenwechsel gesperrt'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RAISE EXCEPTION 'document: in fibu verknüpft, Umklassifizieren gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION app.guard_fibu_referenced_document_scope() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.guard_fibu_referenced_document_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001: Eine Bindung an fibu meint genau die verwiesene
  -- Fassung. Solange sie offen ist, bekommt das Dokument auf keinem Pfad eine
  -- neue Version. Die Dokumentzeile wird zuerst gesperrt (FOR NO KEY UPDATE):
  -- Das Anlegen einer Bindung sperrt sie FOR SHARE und prüft die neueste
  -- Version – wer zuerst sperrt, gewinnt. Die Prüfung ist ein eigenes
  -- Statement nach der Sperre und sieht eine inzwischen committete Bindung.
  PERFORM 1
     FROM public.document d
    WHERE d.id = NEW.document_id
      AND d.tenant_id = COALESCE(app.current_tenant_id(), d.tenant_id)
      FOR NO KEY UPDATE OF d;
  IF EXISTS (
    SELECT 1
      FROM public.fibu_document_reference r
     WHERE r.document_id = NEW.document_id
       AND r.tenant_id = COALESCE(app.current_tenant_id(), r.tenant_id)
       AND r.released_at IS NULL
  ) THEN
    RAISE EXCEPTION 'document_version: in fibu verknüpft, neue Version gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION app.guard_fibu_referenced_document_version() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.guard_tcms_referenced_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- TCMS-NACHWEIS-001 (TCMS Stufe 3): Ein Dokument, auf das ein offener
  -- Nachweis-Verweis des Tax-CMS zeigt, wird auf keinem Pfad still gelöscht
  -- (Soft-Delete). Die Löschaktion der Dokumentablage prüft vorher selbst und
  -- nennt den Grund; dieser Trigger ist die Rückfallebene für jeden Pfad.
  IF EXISTS (
    SELECT 1
      FROM public.tcms_document_reference r
     WHERE r.document_id = OLD.id
       AND r.tenant_id = OLD.tenant_id
       AND r.released_at IS NULL
  ) THEN
    RAISE EXCEPTION 'document: als Nachweis im Tax-CMS verknüpft, Löschen gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION app.guard_tcms_referenced_document() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.guard_tcms_referenced_document_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- TCMS-NACHWEIS-001 (RT3B-K-01): Ein Dokument, auf das ein offener Verweis
  -- des Tax-CMS zeigt, bleibt in dem Rahmen, in dem es verknüpft werden durfte
  -- (app.guard_tcms_document_reference): keine GwG-, Personal- oder private
  -- Mitarbeiterunterlage, kein Lohnbezug, kein Onboarding- oder
  -- Formularbezug. Sonst liefe ein Nachweis etwa als GwG-Beleg in die
  -- GwG-Pflichtvernichtung. Die Umklassifizierung der Ablage prüft vorher
  -- selbst und nennt den Grund; dieser Trigger ist die Rückfallebene für
  -- jeden Pfad (WHEN des Triggers: nur Wechsel in einen solchen Rahmen).
  -- Ebenso bleibt ein gebundenes Dokument bei seinem
  -- Mandanten und Tenant. Ein Wechsel von client_id (auf einen anderen
  -- Mandanten oder NULL) oder tenant_id ließe den Verweis des Tax-CMS auf ein
  -- Dokument eines anderen Mandanten zeigen; die Auslieferung prüft den
  -- Mandanten, der Verweis wäre aber still gebrochen. Kein Anwendungspfad
  -- ändert diese Spalten; gesperrt ist es für jede Rolle.
  IF EXISTS (
    SELECT 1
      FROM public.tcms_document_reference r
     WHERE r.document_id = OLD.id
       AND r.tenant_id = OLD.tenant_id
       AND r.released_at IS NULL
  ) THEN
    IF NEW.client_id IS DISTINCT FROM OLD.client_id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
      RAISE EXCEPTION 'document: als Nachweis im Tax-CMS verknüpft, Mandantenwechsel gesperrt'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RAISE EXCEPTION 'document: als Nachweis im Tax-CMS verknüpft, Umklassifizieren gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION app.guard_tcms_referenced_document_scope() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.guard_tcms_referenced_document_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- TCMS-NACHWEIS-001 (Härtung D3 aus dem Angriffsdurchlauf 3b): Ein Verweis
  -- des Tax-CMS bindet genau die verwiesene Fassung. Solange eine Verknüpfung
  -- offen ist, bekommt das Dokument auf keinem Pfad eine neue Version; die
  -- Versions-Route prüft vorher selbst und nennt den Grund, dieser Trigger ist
  -- die Rückfallebene. Die Dokumentzeile wird zuerst gesperrt (FOR NO KEY
  -- UPDATE): Das Anlegen einer Verknüpfung sperrt sie FOR SHARE und prüft die
  -- neueste Version – wer zuerst sperrt, gewinnt, nie beides. Die Prüfung ist
  -- ein eigenes Statement nach der Sperre und sieht eine inzwischen
  -- committete Verknüpfung.
  PERFORM 1
     FROM public.document d
    WHERE d.id = NEW.document_id
      AND d.tenant_id = COALESCE(app.current_tenant_id(), d.tenant_id)
      FOR NO KEY UPDATE OF d;
  IF EXISTS (
    SELECT 1
      FROM public.tcms_document_reference r
     WHERE r.document_id = NEW.document_id
       AND r.tenant_id = COALESCE(app.current_tenant_id(), r.tenant_id)
       AND r.released_at IS NULL
  ) THEN
    RAISE EXCEPTION 'document_version: als Nachweis im Tax-CMS verknüpft, neue Version gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION app.guard_tcms_referenced_document_version() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.guard_tcms_referenced_document_retention()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- TCMS-NACHWEIS-001, FIBU-NACHWEIS-001, GWG-RETENTION-DESTRUCTION-001 (RT3D-K-01):
  -- Die Steuerfrist rechnet der Claim app.assert_gwg_document_destruction_due aus
  -- created_at; Claim und Aktion prüfen zusätzlich retention_until. Ab der ersten Bindung
  -- (offen oder freigegeben; Verweise und Bindungen werden nie gelöscht) gilt deshalb für
  -- jede Rolle:
  --   - created_at und tenant_id sind unveränderlich, auch solange das Dokument kein
  --     GwG-Beleg ist; nach der Freigabe kann es einer werden
  --     (app.tcms_gwg_evidence_classification_retention).
  --   - Ein GwG-Beleg bleibt GwG-Beleg und bei seinem Mandanten, dessen Mandatsende die
  --     GwG-Frist bestimmt.
  --   - Sein Aufbewahrungsende sinkt nie und wird nie NULL. Ein fehlendes Ende (fail
  --     closed: keine Vernichtung) ersetzt nur ein Ende ab der Steuerfrist.
  -- Kein Anwendungspfad ändert diese Spalten so; einen Wartungsweg gibt es nicht.
  IF NOT app.steuerliche_unterlage(OLD.id) THEN
    RETURN NEW;
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'document: steuerliche Unterlage, Anlagedatum unveränderlich'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'document: steuerliche Unterlage, Tenantwechsel gesperrt'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.classification = 'GWG_EVIDENCE' THEN
    IF NEW.classification IS DISTINCT FROM OLD.classification THEN
      RAISE EXCEPTION 'document: GwG-Beleg und steuerliche Unterlage, Umklassifizieren gesperrt'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.client_id IS DISTINCT FROM OLD.client_id THEN
      RAISE EXCEPTION 'document: GwG-Beleg und steuerliche Unterlage, Mandantenwechsel gesperrt'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.retention_until IS NOT NULL
       AND (NEW.retention_until IS NULL OR NEW.retention_until < OLD.retention_until) THEN
      RAISE EXCEPTION 'document: GwG-Beleg und steuerliche Unterlage, Aufbewahrungsende nie früher'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.retention_until IS NULL
       AND NEW.retention_until < app.tcms_gwg_evidence_tax_retention_until(OLD.created_at) THEN
      RAISE EXCEPTION 'document: GwG-Beleg und steuerliche Unterlage, Aufbewahrungsende vor der Steuerfrist'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION app.guard_tcms_referenced_document_retention() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.raise_tcms_gwg_evidence_retention(p_document_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  raised integer;
  ziel timestamp;
BEGIN
  -- TCMS-NACHWEIS-001, FIBU-NACHWEIS-001, GWG-RETENTION-DESTRUCTION-001: Ein GwG-Beleg, der
  -- auch steuerliche Unterlage ist (app.steuerliche_unterlage), wird bis zum Ende der
  -- GoBD-Frist der Steuerunterlage aufbewahrt (app.tcms_gwg_evidence_tax_retention_until),
  -- nach dem Mandatsende mindestens bis zum Ende der GwG-Frist. Das Ende sinkt nie
  -- (app.guard_tcms_referenced_document_retention); ein später zurückgenommenes oder früher
  -- eingetragenes Mandatsende verkürzt es deshalb nicht.
  -- Nicht angehoben werden ein fehlendes Aufbewahrungsende (NULL hält die Vernichtung
  -- gesperrt; ein Datum würde sie später erlauben) und vorgemerkte oder vernichtete Belege
  -- (eingefroren, app.guard_gwg_document_invite_and_claim); für sie prüft der Claim
  -- app.assert_gwg_document_destruction_due dieselbe Frist.
  -- Läuft mit den Rechten des Aufrufers (RLS des Tenants).
  SELECT GREATEST(
           app.tcms_gwg_evidence_tax_retention_until(doc.created_at),
           app.retention_until_from_utc(c.mandate_ended_at AT TIME ZONE 'UTC', 5)
         )
    INTO ziel
    FROM public.document doc
    LEFT JOIN public.client c
      ON c.id = doc.client_id AND c.tenant_id = doc.tenant_id
   WHERE doc.id = p_document_id;
  UPDATE public.document d
     SET retention_until = ziel
   WHERE d.id = p_document_id
     AND d.classification = 'GWG_EVIDENCE'
     AND d.gwg_destruction_requested_at IS NULL
     AND d.gwg_destroyed_at IS NULL
     AND d.retention_until IS NOT NULL
     AND d.retention_until < ziel
     AND app.steuerliche_unterlage(d.id);
  GET DIAGNOSTICS raised = ROW_COUNT;
  RETURN raised;
END;
$function$;

CREATE OR REPLACE FUNCTION app.tcms_gwg_evidence_mandate_end_retention()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  d record;
BEGIN
  -- TCMS-NACHWEIS-001, FIBU-NACHWEIS-001, GWG-RETENTION-DESTRUCTION-001 (RT3D-K-01): Mit dem
  -- Mandatsende beginnt die GwG-Frist. Für GwG-Belege, die auch steuerliche Unterlage sind,
  -- hält app.raise_tcms_gwg_evidence_retention sie im Aufbewahrungsende fest. Mit
  -- Eigentümerrecht: Jeder solche Beleg wird angehoben, auch wenn die handelnde Person ihn
  -- nicht sieht.
  FOR d IN
    SELECT doc.id
      FROM public.document doc
     WHERE doc.client_id = NEW.id
       AND doc.tenant_id = NEW.tenant_id
       AND doc.classification = 'GWG_EVIDENCE'
       AND app.steuerliche_unterlage(doc.id)
     ORDER BY doc.id
  LOOP
    PERFORM app.raise_tcms_gwg_evidence_retention(d.id);
  END LOOP;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION app.tcms_document_reference_gwg_retention()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- TCMS-NACHWEIS-001: Bei der Bindung eines GwG-Belegs als
  -- Nachweis steigt seine Aufbewahrung auf die GoBD-Frist der Steuerunterlage
  -- (app.raise_tcms_gwg_evidence_retention). Heute weist der Guard der
  -- Verknüpfung GwG-Belege ab (Zugriffsbeschränkung); dieser Trigger hält die
  -- Regel für jeden Pfad, der sie künftig zulässt. Bestehende Bindungen
  -- (Altbestand) hebt die Migration 20261021150000 an.
  PERFORM app.raise_tcms_gwg_evidence_retention(NEW.document_id);
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION app.tcms_document_reference_gwg_retention() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.tcms_gwg_evidence_classification_retention()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- TCMS-NACHWEIS-001 (RT3D-K-01): Wird ein früherer Nachweis
  -- nach der Freigabe seiner Bindung zum GwG-Beleg (Umklassifizierung der
  -- Ablage mit Re-Store in den GwG-Bucket), gilt er ab dann als steuerliche
  -- Unterlage wie ein gebundener GwG-Beleg: Sein Aufbewahrungsende steigt wie
  -- bei einer Bindung (app.raise_tcms_gwg_evidence_retention); bisher hielt
  -- nur der Claim die Steuerfrist.
  PERFORM app.raise_tcms_gwg_evidence_retention(NEW.id);
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION app.tcms_gwg_evidence_classification_retention() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.guard_mandate_artifact_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
 IF EXISTS(SELECT 1 FROM public.mandate_artifact a WHERE a.document_id=OLD.id AND (a.classification IS DISTINCT FROM NEW.classification::text OR a.requires_payroll_access IS DISTINCT FROM NEW.requires_payroll_access OR NEW.shared_with_client_at IS NOT NULL OR NEW.mime_type IS DISTINCT FROM OLD.mime_type)) THEN RAISE EXCEPTION 'artifact protection and private delivery are immutable'; END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION app.guard_mandate_artifact_document() FROM PUBLIC;

-- Altbestand: früher an fibu gebundene GwG-Belege.
DO $migration$
DECLARE
  angehoben integer;
BEGIN
  SELECT COALESCE(sum(app.raise_tcms_gwg_evidence_retention(d.id)), 0) INTO angehoben
    FROM (SELECT DISTINCT r.document_id AS id FROM public.fibu_document_reference r) d;
  RAISE NOTICE 'FIBU-NACHWEIS-001: % Aufbewahrungsenden angehoben.', angehoben;
END
$migration$;

COMMIT;
