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
