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
