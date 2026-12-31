CREATE OR REPLACE FUNCTION app.gwg_guest_check_references(p_invite public.gwg_onboarding_invite, p_kind public.client_kind, p_submission jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_berechtigte TEXT[];
  v_verknuepft TEXT[];
  v_vertretungen TEXT[];
  v_dateien UUID[];
  v_nachweise TEXT[];
BEGIN
  SELECT array_agg(person ->> 'localId') INTO v_berechtigte
    FROM jsonb_array_elements(p_submission -> 'owners') person;
  SELECT COALESCE(array_agg(person ->> 'localId'), '{}'),
         COALESCE(array_agg(person ->> 'linkedOwnerLocalId')
                    FILTER (WHERE person ->> 'linkedOwnerLocalId' IS NOT NULL), '{}')
    INTO v_vertretungen, v_verknuepft
    FROM jsonb_array_elements(p_submission -> 'representatives') person;
  SELECT COALESCE(array_agg(nachweis ->> 'type'), '{}') INTO v_nachweise
    FROM jsonb_array_elements(p_submission -> 'extraDocuments') nachweis;

  IF COALESCE(cardinality(v_berechtigte), 0) NOT BETWEEN 1 AND 50
     OR cardinality(v_vertretungen) > 50
     OR cardinality(v_nachweise) > 20
     OR array_position(v_berechtigte || v_vertretungen, NULL) IS NOT NULL
     OR (SELECT count(DISTINCT id) FROM unnest(v_berechtigte) id) <> cardinality(v_berechtigte)
     OR (SELECT count(DISTINCT id) FROM unnest(v_vertretungen) id) <> cardinality(v_vertretungen)
     OR (SELECT count(DISTINCT id) FROM unnest(v_verknuepft) id) <> cardinality(v_verknuepft)
     OR NOT v_verknuepft <@ v_berechtigte
     OR (p_kind = 'NATPERS') <> (cardinality(v_vertretungen) = 0) THEN
    PERFORM app.gwg_guest_conflict('REFERENCES');
  END IF;

  -- Rechtsträger erklären, ob es einen Registereintrag gibt, und legen den Nachweis dazu vor.
  IF NOT (CASE
       WHEN p_kind = 'NATPERS' THEN COALESCE(p_submission -> 'noRegisterEntry', 'null') = 'null'
       WHEN p_submission -> 'noRegisterEntry' = 'true' THEN 'GESELLSCHAFTSVERTRAG' = ANY (v_nachweise)
       WHEN p_submission -> 'noRegisterEntry' = 'false'
         THEN v_nachweise && ARRAY['HANDELSREGISTERAUSZUG', 'GESELLSCHAFTSVERTRAG']
       ELSE FALSE
     END)
     OR NOT v_nachweise <@ ARRAY['HANDELSREGISTERAUSZUG', 'GESELLSCHAFTSVERTRAG',
                                 'TRANSPARENZREGISTER_AUSZUG', 'VOLLMACHT', 'SONSTIGES'] THEN
    PERFORM app.gwg_guest_conflict('REFERENCES');
  END IF;

  -- Jede Person mit eigenem Ausweis braucht beide Seiten mit gebundener Fassung.
  IF EXISTS (
    SELECT 1
      FROM (SELECT person -> 'identity' AS ausweis
              FROM jsonb_array_elements(p_submission -> 'owners') person
            UNION ALL
            SELECT person -> 'identity'
              FROM jsonb_array_elements(p_submission -> 'representatives') person
             WHERE person ->> 'linkedOwnerLocalId' IS NULL) person
     WHERE COALESCE(ausweis ->> 'type', '') NOT IN ('PERSONALAUSWEIS', 'REISEPASS')
        OR app.canonical_uuid_or_null(ausweis #>> '{front,documentId}') IS NULL
        OR app.canonical_uuid_or_null(ausweis #>> '{back,documentId}') IS NULL
        OR COALESCE(app.gwg_viewport(ausweis #> '{front,view}') ->> 'side', '') <> 'front'
        OR COALESCE(app.gwg_viewport(ausweis #> '{back,view}') ->> 'side', '') <> 'back'
        OR (ausweis #> '{front,documentId}' = ausweis #> '{back,documentId}'
            AND NOT app.gwg_distinct_views(app.gwg_viewport(ausweis #> '{front,view}'),
                                           app.gwg_viewport(ausweis #> '{back,view}')))
  ) THEN
    PERFORM app.gwg_guest_conflict('REFERENCES');
  END IF;

  -- Vorder- und Rückseite einer Person dürfen dieselbe Datei sein, sonst zählt jede nur einmal.
  SELECT array_agg(datei) INTO v_dateien
    FROM (
      SELECT person.folge, app.canonical_uuid_or_null(person.ausweis #>> ARRAY[seite, 'documentId']) AS datei
        FROM (SELECT folge, eintrag -> 'identity' AS ausweis
                FROM jsonb_array_elements(p_submission -> 'owners') WITH ORDINALITY e(eintrag, folge)
              UNION ALL
              SELECT -folge, eintrag -> 'identity'
                FROM jsonb_array_elements(p_submission -> 'representatives')
                     WITH ORDINALITY e(eintrag, folge)
               WHERE eintrag ->> 'linkedOwnerLocalId' IS NULL) person
       CROSS JOIN unnest(ARRAY['front', 'back']) seite
       GROUP BY person.folge, datei
      UNION ALL
      SELECT 0, app.canonical_uuid_or_null(nachweis ->> 'documentId')
        FROM jsonb_array_elements(p_submission -> 'extraDocuments') nachweis
    ) verwendet;
  IF array_position(v_dateien, NULL) IS NOT NULL
     OR (SELECT count(DISTINCT datei) FROM unnest(v_dateien) datei) <> cardinality(v_dateien)
     OR EXISTS (SELECT 1 FROM unnest(v_dateien) datei
                 WHERE datei NOT IN (SELECT erlaubt.document_id
                                       FROM app.gwg_guest_document_ids(p_invite) erlaubt
                                      WHERE erlaubt.geprueft)) THEN
    PERFORM app.gwg_guest_conflict('REFERENCES');
  END IF;
END;
$function$;
