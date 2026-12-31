CREATE OR REPLACE FUNCTION app.gwg_guest_save_identity(p_invite public.gwg_onboarding_invite, p_check_id uuid, p_current public.gwg_id_document[], p_person jsonb, p_natural_client_id uuid, p_page_counts jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_ausweis JSONB := p_person -> 'identity';
  v_vorn UUID := (v_ausweis #>> '{front,documentId}')::uuid;
  v_hinten UUID := (v_ausweis #>> '{back,documentId}')::uuid;
  v_ansicht_vorn JSONB := app.gwg_viewport(v_ausweis #> '{front,view}');
  v_ansicht_hinten JSONB := app.gwg_viewport(v_ausweis #> '{back,view}');
  v_bestand public.gwg_id_document[];
  v_satz UUID;
  v_neu public.gwg_id_document;
  v_datei UUID;
  v_ansichten JSONB;
  v_seite TEXT;
BEGIN
  SELECT array_agg(nachweis) INTO v_bestand
    FROM unnest(p_current) nachweis
   WHERE app.gwg_is_personal_identity(nachweis.type)
     AND nachweis.document_id IN (v_vorn, v_hinten);
  IF (SELECT count(DISTINCT nachweis.document_set_id) FROM unnest(v_bestand) nachweis) > 1
     OR EXISTS (SELECT 1 FROM unnest(v_bestand) nachweis
                 WHERE nachweis.type::text <> v_ausweis ->> 'type') THEN
    PERFORM app.gwg_guest_conflict('IDENTITY');
  END IF;

  v_satz := v_bestand[1].document_set_id;
  SELECT array_agg(nachweis) INTO v_bestand
    FROM unnest(p_current) nachweis WHERE nachweis.document_set_id = v_satz;
  IF v_satz IS NOT NULL AND NOT (
    SELECT bool_and(COALESCE(nachweis.document_id IN (v_vorn, v_hinten), FALSE))
      FROM unnest(v_bestand) nachweis
  ) AND (
    -- Die gezeigte Auswahl, ohne Rücksicht auf die Seite.
    SELECT ARRAY[LEAST(vorn.document_id, hinten.document_id),
                 GREATEST(vorn.document_id, hinten.document_id)]
             IS DISTINCT FROM ARRAY[LEAST(v_vorn, v_hinten), GREATEST(v_vorn, v_hinten)]
           OR vorn.document_id IS NULL OR hinten.document_id IS NULL
      FROM app.gwg_identity_sides(v_bestand) seiten
      LEFT JOIN unnest(v_bestand) vorn ON vorn.id = seiten.front_id
      LEFT JOIN unnest(v_bestand) hinten ON hinten.id = seiten.back_id
  ) THEN
    v_satz := NULL;
  END IF;

  -- Alle Zeilen eines Satzes tragen dieselben Angaben, und nichts davon ist bestätigt. Einen
  -- neuen Ausweis ordnet die Kanzlei dem natürlichen Mandanten selbst zu.
  v_neu.gwg_check_id := p_check_id;
  v_neu.document_set_id := COALESCE(v_satz, gen_random_uuid());
  v_neu.type := (v_ausweis ->> 'type')::public.gwg_id_document_type;
  v_neu.owner_name := p_person ->> 'fullName';
  v_neu.number := v_ausweis ->> 'number';
  v_neu.issued_by := v_ausweis ->> 'issuedBy';
  v_neu.issue_date := (v_ausweis ->> 'issueDate')::date;
  v_neu.expiry_date := (v_ausweis ->> 'expiryDate')::date;
  IF v_satz IS NOT NULL THEN v_neu.natural_client_subject_id := p_natural_client_id; END IF;
  IF v_neu.natural_client_subject_id IS NULL THEN
    v_neu.representative_subject_id := (p_person ->> 'representativeId')::uuid;
    IF v_neu.representative_subject_id IS NULL THEN
      v_neu.beneficial_owner_subject_id := (p_person ->> 'ownerId')::uuid;
    END IF;
  END IF;

  FOR v_datei, v_ansichten, v_seite IN
    SELECT datei, jsonb_agg(ansicht ORDER BY folge), min(name)
      FROM (VALUES (1, v_vorn, v_ansicht_vorn, 'Vorderseite'),
                   (2, v_hinten, v_ansicht_hinten, 'Rückseite')) seite(folge, datei, ansicht, name)
     GROUP BY datei
     ORDER BY min(folge)
  LOOP
    PERFORM app.gwg_guest_check_views(p_invite, v_datei, v_ansichten, p_page_counts);
    IF v_vorn = v_hinten THEN v_seite := 'Vorderseite'; END IF;
    INSERT INTO public.gwg_id_document AS nachweis (
      gwg_check_id, document_set_id, document_id, type, owner_name, number, issued_by, issue_date,
      expiry_date, natural_client_subject_id, beneficial_owner_subject_id,
      representative_subject_id, viewports, notes)
    VALUES (
      p_check_id, v_neu.document_set_id, v_datei, v_neu.type, v_neu.owner_name, v_neu.number,
      v_neu.issued_by, v_neu.issue_date, v_neu.expiry_date, v_neu.natural_client_subject_id,
      v_neu.beneficial_owner_subject_id, v_neu.representative_subject_id, v_ansichten,
      CASE WHEN (p_person -> 'vertretung')::boolean THEN 'Vertretung – ' ELSE '' END
        || v_seite || ' (durch Mandant hochgeladen)')
    ON CONFLICT (gwg_check_id, document_id) DO UPDATE
      SET document_set_id = EXCLUDED.document_set_id,
          viewports = EXCLUDED.viewports
      WHERE nachweis.superseded_at IS NULL
        AND app.gwg_is_personal_identity(nachweis.type);
    -- Die Datei ist hier schon ein Zusatznachweis oder ein abgelöster Ausweis.
    IF NOT FOUND THEN PERFORM app.gwg_guest_conflict('IDENTITY'); END IF;
  END LOOP;

  UPDATE public.gwg_id_document nachweis
     SET type = v_neu.type,
         owner_name = v_neu.owner_name,
         number = v_neu.number,
         issued_by = v_neu.issued_by,
         issue_date = v_neu.issue_date,
         expiry_date = v_neu.expiry_date,
         natural_client_subject_id = v_neu.natural_client_subject_id,
         beneficial_owner_subject_id = v_neu.beneficial_owner_subject_id,
         representative_subject_id = v_neu.representative_subject_id,
         identity_assignment_confirmed_at = NULL,
         identity_assignment_confirmed_by = NULL,
         verified_at = NULL
   WHERE nachweis.gwg_check_id = p_check_id
     AND nachweis.document_set_id = v_neu.document_set_id
     AND nachweis.superseded_at IS NULL;
  RETURN v_neu.document_set_id;
END;
$function$;
