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
