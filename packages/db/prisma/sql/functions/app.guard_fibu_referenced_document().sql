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
