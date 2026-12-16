CREATE OR REPLACE FUNCTION app.guard_fibu_abholung()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001 (fibu-Anbindung F5): Stand einer Abholung. Abhol-ID,
  -- Tenant, Art und erster Zeitpunkt sind unveränderlich, die Bindung an ein
  -- Dokument wird höchstens einmal gesetzt. BESTAETIGT und ABGEWIESEN sind
  -- Endzustände; aus ABGELEGT führt nur die Antwort von fibu heraus
  -- (BESTAETIGT, oder ABGEWIESEN mit BESTAETIGUNG_ABGELEHNT bei 409 bzw.
  -- ABHOLUNG_UNBEKANNT bei 404).
  IF (NEW.id, NEW.tenant_id, NEW.abholung_id, NEW.art, NEW.erstmals_am)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.abholung_id, OLD.art, OLD.erstmals_am) THEN
    RAISE EXCEPTION 'FIBU_ABHOLUNG_UNVERAENDERLICH: Abhol-ID, Art und erster Zeitpunkt sind unveränderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.document_reference_id IS NOT NULL
     AND NEW.document_reference_id IS DISTINCT FROM OLD.document_reference_id THEN
    RAISE EXCEPTION 'FIBU_ABHOLUNG_BINDUNG: Die Bindung einer Abholung wird nur einmal gesetzt.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('BESTAETIGT', 'ABGEWIESEN')
     AND (NEW.status, NEW.grund, NEW.bestaetigt_am)
         IS DISTINCT FROM (OLD.status, OLD.grund, OLD.bestaetigt_am) THEN
    RAISE EXCEPTION 'FIBU_ABHOLUNG_ABGESCHLOSSEN: Eine abgeschlossene Abholung bleibt abgeschlossen.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'ABGELEGT'
     AND NEW.status NOT IN ('ABGELEGT', 'BESTAETIGT')
     AND NEW.grund IS DISTINCT FROM 'BESTAETIGUNG_ABGELEHNT'
     AND NEW.grund IS DISTINCT FROM 'ABHOLUNG_UNBEKANNT' THEN
    RAISE EXCEPTION 'FIBU_ABHOLUNG_ABGELEGT: Eine abgelegte Abholung endet nur mit der Antwort von fibu.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;
