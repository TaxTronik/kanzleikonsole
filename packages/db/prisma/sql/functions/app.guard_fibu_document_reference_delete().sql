CREATE OR REPLACE FUNCTION app.guard_fibu_document_reference_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001: Eine Bindung an fibu ist der Anker der Lösch-,
  -- Versions- und Umklassifizierungssperre und der Idempotenz der Abholung
  -- (eine Bindung je Abholung, auch freigegeben). Sie wird deshalb nie
  -- gelöscht, nur freigegeben. Die App-Rolle hat ohnehin kein DELETE; dieser
  -- Trigger hält die Regel für jede Rolle. Ausnahmen sind die Kaskade beim
  -- Löschen des Tenants (der Tenant ist dann nicht mehr sichtbar) und
  -- freigegebene Bindungen eines GwG-Belegs in seiner Vernichtung durch
  -- app.destroy_gwg_document_versions (GWG-RETENTION-DESTRUCTION-001).
  IF NOT EXISTS (SELECT 1 FROM public.tenant t WHERE t.id = OLD.tenant_id) THEN
    RETURN OLD;
  END IF;
  IF OLD.released_at IS NOT NULL
     AND current_setting('app.gwg_destroy_document_id', TRUE) = OLD.document_id::text
     AND CURRENT_USER = (
       SELECT pg_get_userbyid(p.proowner)
         FROM pg_catalog.pg_proc p
        WHERE p.oid = pg_catalog.to_regprocedure('app.destroy_gwg_document_versions(uuid)')
     ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'fibu_document_reference: eine Bindung wird nie gelöscht, nur freigegeben'
    USING ERRCODE = 'restrict_violation';
END
$function$;
