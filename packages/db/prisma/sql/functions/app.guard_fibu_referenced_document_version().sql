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
