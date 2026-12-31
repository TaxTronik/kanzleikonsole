CREATE OR REPLACE FUNCTION app.gwg_guest_check_views(p_invite public.gwg_onboarding_invite, p_document_id uuid, p_views jsonb, p_page_counts jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_fassung public.document_version;
  v_typ TEXT;
  v_seiten INTEGER := 1;
BEGIN
  -- Erst sperren, dann lesen: eine neue Fassung, Löschung oder Vernichtung wartet.
  SELECT dokument.mime_type INTO v_typ FROM public.document dokument
   WHERE dokument.id = p_document_id FOR SHARE;
  v_fassung := app.gwg_guest_clean_version(p_invite, p_document_id);
  IF v_fassung.id IS NULL
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_views) ansicht
                 WHERE ansicht ->> 'versionId' <> v_fassung.id::text) THEN
    PERFORM app.gwg_guest_conflict('IDENTITY');
  END IF;
  v_typ := COALESCE(v_fassung.mime_type, v_typ);
  IF v_typ = 'application/pdf' THEN
    -- Das ganze Original auf Seite 1 braucht keine Seitenzahl.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_views) ansicht
                WHERE NOT ansicht @> '{"page":1,"x":0,"y":0,"width":1,"height":1,"rotation":0}') THEN
      v_seiten := COALESCE(v_fassung.pdf_page_count, (
        SELECT (gezaehlt ->> 'pages')::integer
          FROM (SELECT p_page_counts -> v_fassung.id::text) zaehlung(gezaehlt)
         WHERE gezaehlt ->> 'sha256' = encode(v_fassung.sha256, 'hex')));
      IF v_seiten IS NULL THEN PERFORM app.gwg_guest_conflict('PAGE_COUNT'); END IF;
    END IF;
  ELSIF v_typ NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
    PERFORM app.gwg_guest_conflict('IDENTITY');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_views) ansicht
              WHERE (ansicht -> 'page')::integer > v_seiten) THEN
    PERFORM app.gwg_guest_conflict('IDENTITY');
  END IF;
END;
$function$;
