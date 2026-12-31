CREATE OR REPLACE FUNCTION app.steuerliche_unterlage(p_document_id uuid)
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
