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
