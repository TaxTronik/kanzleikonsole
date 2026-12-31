-- ACCESS-CLIENT-MODE-001 / ACCESS-TENANT-RLS-001: Wird ein Dokument gelöscht, zeigt kein
-- Rechercheergebnis mehr darauf.
--
-- Ein Ergebnis ohne Zuordnung liest nur die Leitung. Löscht eine andere Person das
-- abgelegte Dokument, traf ihr UPDATE keine Zeile: Das Ergebnis blieb als „in der Ablage“
-- stehen und ließ sich nicht erneut ablegen. Beide Funktionen geben nichts über das
-- Ergebnis preis, höchstens die Zahl der gelösten Verweise.
BEGIN;

-- Sperrt die Ergebnisse vor dem Protokoll, damit Löschen und Ablegen dieselbe Reihenfolge
-- einhalten. Ändert nichts; die Sperren enden mit der Transaktion.
CREATE FUNCTION app.lock_research_shelf_links(p_document_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF' OR app.client_scope() IS NULL THEN
    RAISE EXCEPTION 'lock_research_shelf_links: nur für Personal der Kanzlei'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1
     FROM public.risk_research_result result
    WHERE result.tenant_id = app.current_tenant_id()
      AND result.shelf_document_id = ANY (p_document_ids)
    ORDER BY result.id
      FOR UPDATE;
END;
$function$;
REVOKE ALL ON FUNCTION app.lock_research_shelf_links(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_research_shelf_links(uuid[]) TO taxtronik_app, taxtronik_owner;

-- Zugriff belegt die Löschung selbst: Nur wer das Dokument gerade gelöscht hat (dafür
-- galten die Policies von document), löst die Verweise darauf.
CREATE FUNCTION app.release_research_shelf_link(p_document_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  released integer;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF' OR app.client_scope() IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.document d
        WHERE d.id = p_document_id
          AND d.tenant_id = app.current_tenant_id()
          AND d.deleted_at IS NOT NULL
          AND d.deleted_by_staff = app.current_actor_id()
     ) THEN
    RAISE EXCEPTION 'release_research_shelf_link: nur nach dem Löschen des Dokuments'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.risk_research_result result
     SET shelf_document_id = NULL
   WHERE result.tenant_id = app.current_tenant_id()
     AND result.shelf_document_id = p_document_id;
  GET DIAGNOSTICS released = ROW_COUNT;
  RETURN released;
END;
$function$;
REVOKE ALL ON FUNCTION app.release_research_shelf_link(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.release_research_shelf_link(uuid) TO taxtronik_app, taxtronik_owner;

COMMIT;
