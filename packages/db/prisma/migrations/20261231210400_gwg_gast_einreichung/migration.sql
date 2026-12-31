-- GWG-SELF-ONBOARDING-001, ACCESS-TENANT-RLS-001: Einreichung der Selbstauskunft als Gast.
--
-- Eine Funktion, weil die Einreichung ganz oder gar nicht gilt: Einmaligkeit, Stammdaten,
-- Personen, Ausweise, Protokoll, Hinweis an die Kanzlei und Einwilligung in einem Schritt. Einzelne
-- Funktionen ließen sich auslassen, etwa die Einwilligung. Die Anwendung prüft weiter das Format
-- der Angaben; die Datenbank prüft, worauf sie sich beziehen, und führt sie mit dem Bestand der
-- Kanzlei zusammen, den der Gast nicht sieht.
--
-- Eingereichte Angaben bestätigen nichts: Prüfung, Ausweise und Zuordnungen bleiben unbestätigt,
-- die Risikobewertung wird leer, der Mandant nie aktiv (GWG-ACTIVATION-GATE-001).
--
-- Innere Konflikte melden SQLSTATE GW001 mit einem Kennwort. app.gwg_guest_submit nimmt dann
-- alles zurück und gibt das Kennwort weiter.
BEGIN;

CREATE FUNCTION app.gwg_guest_conflict(p_code text) RETURNS void
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'GW001', MESSAGE = p_code;
END;
$function$;

-- Beide Seiten aus einer Datei brauchen unterschiedliche Ausschnitte (distinctIdentityViews).
CREATE FUNCTION app.gwg_distinct_views(p_front jsonb, p_back jsonb) RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_front -> 'versionId' = p_back -> 'versionId'
     AND (p_front - ARRAY['side', 'rotation']) <> (p_back - ARRAY['side', 'rotation'])
$function$;

-- Bezüge der Einreichung wie validateOnboardingSubmission (submission-validation.ts). Verweigert
-- fremde und doppelt verwendete Dateien, verwaiste Rollen und fehlende Nachweise.
CREATE FUNCTION app.gwg_guest_check_references(
  p_invite public.gwg_onboarding_invite,
  p_kind public.client_kind,
  p_submission jsonb
) RETURNS void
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

-- Neuer Prüfentwurf der Ersteinladung, wie startFreshGwgReviewTx (server/gwg/reverification.ts):
-- Ältere offene und bestätigte Prüfungen enden, und der Mandant ist nicht mehr aktiv.
CREATE FUNCTION app.gwg_guest_start_review(
  p_invite public.gwg_onboarding_invite,
  OUT check_id uuid,
  OUT invalidated_checks integer,
  OUT client_deactivated boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_jetzt TIMESTAMP(3) := statement_timestamp() AT TIME ZONE 'UTC';
BEGIN
  INSERT INTO public.gwg_check (tenant_id, client_id, status, change_scope, created_at, updated_at)
  SELECT p_invite.tenant_id, p_invite.client_id, 'DRAFT', 'INITIAL',
         GREATEST(v_jetzt, max(pruefung.created_at) + INTERVAL '1 millisecond'), v_jetzt
    FROM public.gwg_check pruefung
   WHERE pruefung.tenant_id = p_invite.tenant_id AND pruefung.client_id = p_invite.client_id
  RETURNING id INTO check_id;
  UPDATE public.gwg_check pruefung
     SET status = 'EXPIRED', updated_at = v_jetzt
   WHERE pruefung.tenant_id = p_invite.tenant_id
     AND pruefung.client_id = p_invite.client_id
     AND pruefung.status IN ('DRAFT', 'IN_REVIEW', 'VERIFIED')
     AND pruefung.destroyed_at IS NULL
     AND pruefung.id <> check_id;
  GET DIAGNOSTICS invalidated_checks = ROW_COUNT;
  UPDATE public.client mandant
     SET allow_active = FALSE, updated_at = v_jetzt
   WHERE mandant.id = p_invite.client_id AND mandant.allow_active;
  client_deactivated := FOUND OR invalidated_checks > 0;
END;
$function$;

-- GWG-REVERIFICATION-VALIDITY-001: geänderte Stammdaten wie changedGwgFields (master-data.ts).
-- Leerraum am Rand, wie trim() ihn kennt, und die Schreibweise des Landes sind keine Änderung.
CREATE FUNCTION app.gwg_changed_master_data(p_before jsonb, p_after jsonb) RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT COALESCE(array_agg(feld ORDER BY folge), '{}')
    FROM unnest(ARRAY['name', 'street', 'postalCode', 'city', 'countryIso'])
         WITH ORDINALITY AS eintrag(feld, folge)
   CROSS JOIN LATERAL (
     SELECT NULLIF(btrim(p_before ->> feld, leerraum), '') AS vorher,
            NULLIF(btrim(p_after ->> feld, leerraum), '') AS nachher
       FROM (VALUES (E'\t\n\u000b\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'))
            AS zeichen(leerraum)
   ) wert
   WHERE CASE feld WHEN 'countryIso' THEN upper(vorher) ELSE vorher END
         IS DISTINCT FROM CASE feld WHEN 'countryIso' THEN upper(nachher) ELSE nachher END
$function$;

-- Ersetzt die Personen des Entwurfs durch die eingereichten. Wer unter derselben Kennung schon
-- erfasst war, behält sie samt Anker und Vermerken der Kanzlei. Liefert je Person mit eigenem
-- Ausweis die jetzigen Kennungen; die Folge ist die der Einreichung.
CREATE FUNCTION app.gwg_guest_replace_people(
  p_check_id uuid,
  p_owners public.gwg_beneficial_owner[],
  p_representatives public.gwg_representative[],
  p_submission jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_berechtigte JSONB;
  v_vertretungen JSONB;
BEGIN
  DELETE FROM public.gwg_representative vertretung WHERE vertretung.gwg_check_id = p_check_id;
  DELETE FROM public.gwg_beneficial_owner person WHERE person.gwg_check_id = p_check_id;

  SELECT jsonb_agg(eintrag || jsonb_build_object('id', COALESCE(alt.id, gen_random_uuid()))
                   ORDER BY folge)
    INTO v_berechtigte
    FROM jsonb_array_elements(p_submission -> 'owners') WITH ORDINALITY e(eintrag, folge)
    LEFT JOIN unnest(p_owners) alt ON alt.id::text = eintrag ->> 'localId';
  SELECT COALESCE(jsonb_agg(
           eintrag || jsonb_build_object(
             'id', COALESCE(alt.id, gen_random_uuid()),
             'ownerId', (SELECT person -> 'id' FROM jsonb_array_elements(v_berechtigte) person
                          WHERE person ->> 'localId' = eintrag ->> 'linkedOwnerLocalId'))
           ORDER BY folge), '[]'::jsonb)
    INTO v_vertretungen
    FROM jsonb_array_elements(p_submission -> 'representatives') WITH ORDINALITY e(eintrag, folge)
    LEFT JOIN unnest(p_representatives) alt ON alt.id::text = eintrag ->> 'localId';

  INSERT INTO public.gwg_beneficial_owner (
    id, gwg_check_id, full_name, birth_date, birth_place, nationality, residence, ownership_pct,
    is_pep, notes, person_anchor_id, identity_assisted_fields)
  SELECT person.id, p_check_id, person."fullName", person."birthDate", person."birthPlace",
         person.nationality, person.residence, person."ownershipPct", person."isPep",
         -- Nur die Anteilsangabe ist neu; andere Zeilen sind Vermerke der Kanzlei.
         NULLIF(concat_ws(E'\n',
           NULLIF(btrim((SELECT string_agg(zeile, E'\n' ORDER BY nummer)
                           FROM string_to_table(alt.notes, E'\n') WITH ORDINALITY t(zeile, nummer)
                          WHERE zeile !~ '^Anteil:'), E' \t\r\n'), ''),
           person."shareNote"), ''),
         COALESCE(alt.person_anchor_id, (
           SELECT frueher.person_anchor_id
             FROM jsonb_to_recordset(v_vertretungen) AS rolle("localId" text, "ownerId" uuid)
             JOIN unnest(p_representatives) frueher ON frueher.id::text = rolle."localId"
            WHERE rolle."ownerId" = person.id)),
         person."identityAssistedFields"
    FROM jsonb_array_elements(v_berechtigte) WITH ORDINALITY eintrag(wert, folge)
   CROSS JOIN LATERAL jsonb_to_record(eintrag.wert) AS person(
           id uuid, "fullName" text, "birthDate" date, "birthPlace" text, nationality text,
           residence text, "ownershipPct" numeric, "shareNote" text, "isPep" boolean,
           "identityAssistedFields" text[])
    LEFT JOIN unnest(p_owners) alt ON alt.id = person.id
   ORDER BY eintrag.folge;

  -- GWG-REPRESENTATIVE-AUTHORITY-001: Bei der Doppelrolle stammen alle Angaben vom verknüpften
  -- Berechtigten. Sonst bleibt, was die Kanzlei zu dieser Person erfasst hat; das Formular fragt
  -- es nicht ab.
  INSERT INTO public.gwg_representative (
    id, gwg_check_id, position, full_name, birth_date, birth_place, residence, nationality, is_pep,
    linked_beneficial_owner_id, person_anchor_id, identity_assisted_fields)
  SELECT person.id, p_check_id, eintrag.folge - 1,
         COALESCE(berechtigt.full_name, person."fullName"),
         CASE WHEN berechtigt.id IS NULL THEN alt.birth_date ELSE berechtigt.birth_date END,
         CASE WHEN berechtigt.id IS NULL THEN alt.birth_place ELSE berechtigt.birth_place END,
         CASE WHEN berechtigt.id IS NULL THEN alt.residence ELSE berechtigt.residence END,
         CASE WHEN berechtigt.id IS NULL THEN alt.nationality ELSE berechtigt.nationality END,
         CASE WHEN berechtigt.id IS NULL THEN alt.is_pep ELSE berechtigt.is_pep END,
         berechtigt.id,
         (SELECT frueher.person_anchor_id FROM unnest(p_representatives) frueher
           WHERE frueher.id = person.id),
         CASE WHEN berechtigt.id IS NULL THEN person."identityAssistedFields" ELSE '{}' END
    FROM jsonb_array_elements(v_vertretungen) WITH ORDINALITY eintrag(wert, folge)
   CROSS JOIN LATERAL jsonb_to_record(eintrag.wert) AS person(
           id uuid, "fullName" text, "ownerId" uuid, "identityAssistedFields" text[])
    LEFT JOIN public.gwg_beneficial_owner berechtigt ON berechtigt.id = person."ownerId"
    LEFT JOIN unnest(p_representatives) alt
           ON alt.id = person.id AND app.gwg_same_person_name(alt.full_name, person."fullName");

  UPDATE public.gwg_check pruefung
     SET representative_names = ARRAY(
           SELECT vertretung.full_name FROM public.gwg_representative vertretung
            WHERE vertretung.gwg_check_id = p_check_id
            ORDER BY vertretung.position),
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE pruefung.id = p_check_id;

  -- Eine verknüpfte Doppelrolle ist eine Person mit einem gemeinsamen Ausweis.
  RETURN (
    SELECT jsonb_agg(person ORDER BY person -> 'vertretung', folge)
      FROM (
        SELECT folge, jsonb_build_object(
                 'localId', eintrag -> 'localId', 'fullName', eintrag -> 'fullName',
                 'ownerId', eintrag -> 'id', 'representativeId', rolle.wert -> 'id',
                 'localIds', jsonb_build_array(eintrag -> 'localId')
                   || CASE WHEN rolle.wert IS NULL THEN '[]'
                           ELSE jsonb_build_array(rolle.wert -> 'localId') END,
                 'identity', eintrag -> 'identity', 'vertretung', FALSE) AS person
          FROM jsonb_array_elements(v_berechtigte) WITH ORDINALITY e(eintrag, folge)
          LEFT JOIN jsonb_array_elements(v_vertretungen) rolle(wert)
                 ON rolle.wert -> 'ownerId' = eintrag -> 'id'
        UNION ALL
        SELECT folge, jsonb_build_object(
                 'localId', eintrag -> 'localId', 'fullName', eintrag -> 'fullName',
                 'ownerId', NULL, 'representativeId', eintrag -> 'id',
                 'localIds', jsonb_build_array(eintrag -> 'localId'),
                 'identity', eintrag -> 'identity', 'vertretung', TRUE)
          FROM jsonb_array_elements(v_vertretungen) WITH ORDINALITY e(eintrag, folge)
         WHERE eintrag ->> 'linkedOwnerLocalId' IS NULL
      ) personen);
END;
$function$;

-- Welche früheren Ausweise gehören zu welcher eingereichten Person, auch abgelöste? Eine
-- Doppelrolle ist eine Person; bestehen ihre Einträge danach getrennt weiter, behält jeder den
-- unter seiner Kennung gespeicherten. Nennt das Formular unter derselben Kennung jemand anderen,
-- gehört der alte Ausweis nicht dazu. Den des natürlichen Mandanten trägt, wer wie er heißt.
CREATE FUNCTION app.gwg_guest_previous_identities(
  p_documents public.gwg_id_document[],
  p_owners public.gwg_beneficial_owner[],
  p_representatives public.gwg_representative[],
  p_people jsonb,
  p_natural_local_id text
) RETURNS TABLE(document_row_id uuid, local_id text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  WITH person AS (
    SELECT wert ->> 'localId' AS local_id, wert ->> 'fullName' AS name, folge,
           ARRAY(SELECT jsonb_array_elements_text(wert -> 'localIds')) AS kennungen
      FROM jsonb_array_elements(p_people) WITH ORDINALITY e(wert, folge)
  ), frueher AS (
    SELECT alt.id, alt.full_name AS name FROM unnest(p_owners) alt
    UNION ALL
    SELECT alt.id, alt.full_name FROM unnest(p_representatives) alt
  ), ausweis AS (
    SELECT nachweis.id, nachweis.natural_client_subject_id,
           COALESCE(nachweis.representative_subject_id, nachweis.beneficial_owner_subject_id)
             AS person_id
      FROM unnest(p_documents) nachweis
     WHERE app.gwg_is_personal_identity(nachweis.type)
  )
  SELECT DISTINCT ON (ausweis.id) ausweis.id, person.local_id
    FROM ausweis
    LEFT JOIN frueher ON frueher.id = ausweis.person_id
    JOIN person ON CASE
      WHEN ausweis.natural_client_subject_id IS NOT NULL THEN person.local_id = p_natural_local_id
      ELSE app.gwg_same_person_name(frueher.name, person.name)
        AND (frueher.id::text = ANY (person.kennungen) OR EXISTS (
          SELECT 1 FROM unnest(p_representatives) rolle
           WHERE rolle.linked_beneficial_owner_id IS NOT NULL
             AND frueher.id IN (rolle.id, rolle.linked_beneficial_owner_id)
             AND (rolle.id::text = ANY (person.kennungen)
               OR rolle.linked_beneficial_owner_id::text = ANY (person.kennungen))))
    END
   ORDER BY ausweis.id, (frueher.id::text = ANY (person.kennungen)) DESC NULLS LAST, person.folge
$function$;

-- Ansichten einer Datei gegen ihre neueste geprüfte Fassung. PDF-Seiten zählt der Lesedienst beim
-- Upload; für ältere Dateien nennt sie der Portalprozess zu genau dieser Fassung und Prüfsumme.
CREATE FUNCTION app.gwg_guest_check_views(
  p_invite public.gwg_onboarding_invite,
  p_document_id uuid,
  p_views jsonb,
  p_page_counts jsonb
) RETURNS void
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

-- Speichert den eingereichten Ausweis einer Person und liefert seinen Nachweissatz.
--
-- GWG-IDENTIFICATION-EVIDENCE-001: Der bisherige Satz gilt weiter, wenn alle seine Dateien wieder
-- eingereicht werden oder der Mandant an der gezeigten Auswahl nichts geändert hat: Eine von der
-- Kanzlei neben einem beidseitigen PDF ergänzte Datei zeigt ihm das Formular nicht. Sonst ist es
-- ein neuer Ausweis; die behaltene Datei wechselt in dessen Satz, die ersetzte bleibt im alten.
CREATE FUNCTION app.gwg_guest_save_identity(
  p_invite public.gwg_onboarding_invite,
  p_check_id uuid,
  p_current public.gwg_id_document[],
  p_person jsonb,
  p_natural_client_id uuid,
  p_page_counts jsonb
) RETURNS uuid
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

-- GWG-IDENTIFICATION-EVIDENCE-001: Reicht der Mandant für eine Person andere Ausweisdateien ein,
-- lösen sie die bisherigen ab; deren Hinweise sind erledigt. Alle früheren Ausweise bleiben ihr
-- zugeordnet, auch die schon vorher abgelösten: unter der bisherigen Kennung, solange es sie
-- gibt, und dort nur bei unveränderten Angaben mit ihrer Bestätigung. So hält es die Datenbank
-- auch, wenn die Kanzlei eine Person ändert. Liefert die Zahl der jetzt abgelösten Zeilen.
CREATE FUNCTION app.gwg_guest_keep_previous(
  p_invite public.gwg_onboarding_invite,
  p_previous public.gwg_id_document[],
  p_person jsonb,
  p_document_set_id uuid,
  p_unchanged uuid[]
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_berechtigt UUID := (p_person ->> 'ownerId')::uuid;
  v_vertretung UUID := (p_person ->> 'representativeId')::uuid;
  v_jetzt TIMESTAMPTZ := date_trunc('milliseconds', clock_timestamp());
  v_abgeloest TEXT[];
BEGIN
  UPDATE public.gwg_id_document nachweis
     SET superseded_at = COALESCE(alt.superseded_at, v_jetzt),
         superseded_by_document_set_id = CASE
           WHEN alt.superseded_at IS NULL THEN p_document_set_id
           ELSE alt.superseded_by_document_set_id END,
         beneficial_owner_subject_id = CASE WHEN ziel.person_id = v_berechtigt THEN v_berechtigt END,
         representative_subject_id = CASE WHEN ziel.person_id = v_vertretung THEN v_vertretung END,
         identity_assignment_confirmed_at =
           CASE WHEN ziel.bestaetigt THEN alt.identity_assignment_confirmed_at END,
         identity_assignment_confirmed_by =
           CASE WHEN ziel.bestaetigt THEN alt.identity_assignment_confirmed_by END,
         verified_at = CASE WHEN ziel.bestaetigt THEN alt.verified_at END
    FROM unnest(p_previous) alt
   CROSS JOIN LATERAL (
     SELECT COALESCE(alt.representative_subject_id, alt.beneficial_owner_subject_id)
   ) bisher(person_id)
   CROSS JOIN LATERAL (
     -- Der natürliche Mandant wird nicht neu angelegt; ihm bleibt sein Ausweis, wie er war.
     SELECT CASE WHEN alt.natural_client_subject_id IS NOT NULL THEN NULL
                 WHEN bisher.person_id IN (v_berechtigt, v_vertretung) THEN bisher.person_id
                 ELSE COALESCE(v_vertretung, v_berechtigt) END,
            alt.natural_client_subject_id IS NOT NULL
              OR COALESCE(bisher.person_id IN (v_berechtigt, v_vertretung)
                          AND bisher.person_id = ANY (p_unchanged), FALSE)
   ) ziel(person_id, bestaetigt)
   WHERE nachweis.id = alt.id;

  SELECT array_agg(alt.id::text) INTO v_abgeloest
    FROM unnest(p_previous) alt WHERE alt.superseded_at IS NULL;
  UPDATE public.notification hinweis
     SET read_at = v_jetzt AT TIME ZONE 'UTC'
   WHERE hinweis.tenant_id = p_invite.tenant_id
     AND hinweis.read_at IS NULL
     AND hinweis.resource_type = 'gwg_id_document'
     AND hinweis.resource_id = ANY (v_abgeloest);
  RETURN COALESCE(cardinality(v_abgeloest), 0);
END;
$function$;

-- Legt die eingereichten Dateien ab: Ausweise im Ordner ihrer Person, Zusatznachweise in „GwG“.
CREATE FUNCTION app.gwg_guest_file_documents(
  p_invite public.gwg_onboarding_invite,
  p_people jsonb,
  p_extra_documents jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_wurzel UUID := app.gwg_ensure_folder(p_invite, NULL, 'GwG');
  v_ordner UUID;
  v_dateien UUID[];
  v_name TEXT;
  v_zahl INTEGER;
BEGIN
  FOR v_name, v_dateien IN
    SELECT person ->> 'fullName',
           ARRAY(SELECT DISTINCT (person #>> ARRAY['identity', seite, 'documentId'])::uuid
                   FROM unnest(ARRAY['front', 'back']) seite)
      FROM jsonb_array_elements(p_people) WITH ORDINALITY e(person, folge)
     ORDER BY folge
  LOOP
    v_ordner := app.gwg_ensure_folder(p_invite, v_wurzel, v_name);
    UPDATE public.document dokument
       SET folder_id = v_ordner, updated_at = clock_timestamp() AT TIME ZONE 'UTC'
     WHERE dokument.id = ANY (v_dateien)
       AND dokument.tenant_id = p_invite.tenant_id
       AND dokument.client_id = p_invite.client_id
       AND dokument.classification = 'GWG_EVIDENCE'
       AND dokument.deleted_at IS NULL;
    GET DIAGNOSTICS v_zahl = ROW_COUNT;
    IF v_zahl <> cardinality(v_dateien) THEN PERFORM app.gwg_guest_conflict('IDENTITY'); END IF;
  END LOOP;

  v_dateien := ARRAY(SELECT (nachweis ->> 'documentId')::uuid
                       FROM jsonb_array_elements(p_extra_documents) nachweis);
  UPDATE public.document dokument
     SET folder_id = v_wurzel, updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE dokument.id = ANY (v_dateien)
     AND dokument.tenant_id = p_invite.tenant_id
     AND dokument.client_id = p_invite.client_id
     AND dokument.classification = 'GWG_EVIDENCE'
     AND dokument.deleted_at IS NULL;
  GET DIAGNOSTICS v_zahl = ROW_COUNT;
  IF v_zahl <> cardinality(v_dateien) THEN PERFORM app.gwg_guest_conflict('IDENTITY'); END IF;
END;
$function$;

-- Speichert alle eingereichten Nachweise und liefert die Zahl der abgelösten Ausweiszeilen.
-- p_documents, p_owners und p_representatives sind der Stand vor der Einreichung.
CREATE FUNCTION app.gwg_guest_save_evidence(
  p_invite public.gwg_onboarding_invite,
  p_check_id uuid,
  p_documents public.gwg_id_document[],
  p_owners public.gwg_beneficial_owner[],
  p_representatives public.gwg_representative[],
  p_people jsonb,
  p_previous_client_name text,
  p_submission jsonb
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_mandant public.client;
  v_aktuell public.gwg_id_document[];
  v_frueher public.gwg_id_document[];
  v_zuordnung JSONB;
  v_unveraendert UUID[];
  v_selbst TEXT;
  v_name TEXT;
  v_person JSONB;
  v_eingereicht UUID[];
  v_satz UUID;
  v_abgeloest INTEGER := 0;
BEGIN
  SELECT * INTO STRICT v_mandant FROM public.client mandant WHERE mandant.id = p_invite.client_id;
  SELECT array_agg(nachweis) INTO v_aktuell
    FROM unnest(p_documents) nachweis WHERE nachweis.superseded_at IS NULL;

  -- Der natürliche Mandant ist die eine Person, die wie er heißt, sonst die mit seinem
  -- bisherigen Namen.
  IF v_mandant.kind = 'NATPERS' THEN
    FOREACH v_name IN ARRAY ARRAY[v_mandant.name, p_previous_client_name] LOOP
      SELECT CASE WHEN count(*) = 1 THEN min(person ->> 'localId') END INTO v_selbst
        FROM jsonb_array_elements(p_people) person
       WHERE app.gwg_same_person_name(v_name, person ->> 'fullName');
      EXIT WHEN v_selbst IS NOT NULL;
    END LOOP;
  END IF;
  SELECT COALESCE(jsonb_object_agg(frueher.document_row_id, frueher.local_id), '{}'::jsonb)
    INTO v_zuordnung
    FROM app.gwg_guest_previous_identities(
      p_documents, p_owners, p_representatives, p_people, v_selbst) frueher;

  -- Unter derselben Kennung mit denselben Angaben weiter erfasst: Dann gilt eine Bestätigung an
  -- einem abgelösten Ausweis weiter. Verglichen wie in personIdentityChanged.
  SELECT array_agg(neu.id) INTO v_unveraendert
    FROM (
      SELECT id, full_name, birth_date, birth_place, residence, nationality
        FROM public.gwg_beneficial_owner WHERE gwg_check_id = p_check_id
      UNION ALL
      SELECT id, full_name, birth_date, birth_place, residence, nationality
        FROM public.gwg_representative WHERE gwg_check_id = p_check_id
    ) neu
    JOIN (
      SELECT id, full_name, birth_date, birth_place, residence, nationality FROM unnest(p_owners)
      UNION ALL
      SELECT id, full_name, birth_date, birth_place, residence, nationality
        FROM unnest(p_representatives)
    ) alt ON alt.id = neu.id
   WHERE app.gwg_person_name(alt.full_name) = app.gwg_person_name(neu.full_name)
     AND alt.birth_date IS NOT DISTINCT FROM neu.birth_date
     AND COALESCE(alt.birth_place, '') = COALESCE(neu.birth_place, '')
     AND COALESCE(alt.residence, '') = COALESCE(neu.residence, '')
     AND COALESCE(alt.nationality, '') = COALESCE(neu.nationality, '');

  v_eingereicht := ARRAY(
    SELECT (person #>> ARRAY['identity', seite, 'documentId'])::uuid
      FROM jsonb_array_elements(p_people) person, unnest(ARRAY['front', 'back']) seite);
  FOR v_person IN SELECT person FROM jsonb_array_elements(p_people) WITH ORDINALITY e(person, folge)
                   ORDER BY folge
  LOOP
    SELECT array_agg(nachweis ORDER BY nachweis.id) INTO v_frueher
      FROM unnest(p_documents) nachweis
     WHERE v_zuordnung ->> nachweis.id::text = v_person ->> 'localId';
    v_satz := app.gwg_guest_save_identity(
      p_invite, p_check_id, v_aktuell, v_person,
      (SELECT nachweis.natural_client_subject_id
         FROM unnest(v_frueher) WITH ORDINALITY nachweis
        WHERE nachweis.document_id = ANY (v_eingereicht)
        ORDER BY nachweis.ordinality LIMIT 1),
      p_submission -> 'pageCounts');
    v_abgeloest := v_abgeloest + app.gwg_guest_keep_previous(
      p_invite,
      ARRAY(SELECT nachweis FROM unnest(v_frueher) nachweis
             WHERE nachweis.superseded_at IS NOT NULL
                OR (nachweis.document_set_id <> v_satz
                    AND NOT COALESCE(nachweis.document_id = ANY (v_eingereicht), FALSE))),
      v_person, v_satz, v_unveraendert);
  END LOOP;

  -- Ausweise neu angelegter Personen verlieren ihre Bestätigung mit der gelöschten Zeile, der des
  -- natürlichen Mandanten nicht. Ein abgelöster behält sie, solange der Mandant noch so heißt.
  UPDATE public.gwg_id_document nachweis
     SET identity_assignment_confirmed_at = NULL,
         identity_assignment_confirmed_by = NULL,
         verified_at = NULL
   WHERE nachweis.gwg_check_id = p_check_id
     AND nachweis.natural_client_subject_id IS NOT NULL
     AND num_nonnulls(nachweis.verified_at, nachweis.identity_assignment_confirmed_at,
                      nachweis.identity_assignment_confirmed_by) > 0
     AND (nachweis.superseded_at IS NULL
          OR NOT app.gwg_same_person_name(nachweis.owner_name, v_mandant.name));

  INSERT INTO public.gwg_id_document AS nachweis (
    gwg_check_id, type, owner_name, document_id, notes)
  SELECT p_check_id, (eintrag ->> 'type')::public.gwg_id_document_type, v_mandant.name,
         (eintrag ->> 'documentId')::uuid,
         'Rechtsträger-/Zusatznachweis (durch Mandant hochgeladen)'
    FROM jsonb_array_elements(p_submission -> 'extraDocuments') WITH ORDINALITY e(eintrag, folge)
   ORDER BY folge
  ON CONFLICT (gwg_check_id, document_id) DO UPDATE
    SET type = EXCLUDED.type, owner_name = EXCLUDED.owner_name;
  RETURN v_abgeloest;
END;
$function$;

-- Hinweis an die Betreuenden, sonst an ADMIN/PARTNER, sonst an alle Berechtigten
-- (ACCESS-NOTIFICATION-RECIPIENT-001). Ein ungelesener wird aktualisiert.
CREATE FUNCTION app.gwg_guest_notify_submission(
  p_invite public.gwg_onboarding_invite,
  p_client_name text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_empfaenger UUID[];
  v_person UUID;
  v_text TEXT := replace(regexp_replace(
    p_client_name || ' hat GwG-Angaben und Unterlagen übermittelt.',
    '[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]',
    '', 'g'), '<', '‹');
BEGIN
  v_empfaenger := ARRAY(
    SELECT zustaendig.staff_id
      FROM public.client_responsibility zustaendig
     WHERE zustaendig.tenant_id = p_invite.tenant_id
       AND zustaendig.client_id = p_invite.client_id
       AND zustaendig.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
     GROUP BY zustaendig.staff_id
    HAVING app.notification_recipient_has_access(
             p_invite.tenant_id, zustaendig.staff_id, p_invite.client_id)
     ORDER BY min(zustaendig.created_at), zustaendig.staff_id);
  IF cardinality(v_empfaenger) = 0 THEN
    v_empfaenger := ARRAY(
      SELECT leitung.staff_id FROM app.client_management_recipients(p_invite.client_id) leitung);
  END IF;
  IF cardinality(v_empfaenger) = 0 THEN v_empfaenger := ARRAY[NULL::uuid]; END IF;

  FOREACH v_person IN ARRAY v_empfaenger LOOP
    -- Dieselbe Sperre wie upsertNotificationTx (packages/db).
    PERFORM pg_advisory_xact_lock(hashtextextended(
      concat('notify:', p_invite.tenant_id, ':', v_person,
             ':GWG_ONBOARDING_SUBMITTED:gwg_onboarding_invite:', p_invite.id), 0));
    UPDATE public.notification hinweis
       SET title = 'GwG-Onboarding eingereicht', body = v_text,
           href = '/staff/clients/' || p_invite.client_id::text || '/gwg',
           created_at = clock_timestamp() AT TIME ZONE 'UTC'
     WHERE hinweis.id = (
       SELECT offen.id FROM public.notification offen
        WHERE offen.tenant_id = p_invite.tenant_id
          AND offen.staff_id IS NOT DISTINCT FROM v_person
          AND offen.kind = 'GWG_ONBOARDING_SUBMITTED'
          AND offen.resource_type = 'gwg_onboarding_invite'
          AND offen.resource_id = p_invite.id::text
          AND offen.read_at IS NULL
        LIMIT 1);
    IF NOT FOUND THEN
      INSERT INTO public.notification (
        tenant_id, staff_id, kind, title, body, href, resource_type, resource_id)
      VALUES (
        p_invite.tenant_id, v_person, 'GWG_ONBOARDING_SUBMITTED', 'GwG-Onboarding eingereicht',
        v_text, '/staff/clients/' || p_invite.client_id::text || '/gwg',
        'gwg_onboarding_invite', p_invite.id::text);
    END IF;
  END LOOP;
END;
$function$;

-- DSGVO-CONSENT-SNAPSHOT-001: Einwilligung zur gezeigten Fassung. Hinweis und Auswahl rendert der
-- Portalprozess aus app.gwg_guest_privacy; hat sich deren Grundlage seither geändert, gilt die
-- Anzeige nicht mehr. Bewusst zuletzt: Die Katalogsperre gilt für die ganze Kanzlei.
CREATE FUNCTION app.gwg_guest_save_consent(
  p_invite public.gwg_onboarding_invite,
  p_consent jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einwilligung UUID;
  v_fassung INTEGER := (p_consent ->> 'noticeVersion')::integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'privacy.consent_options:' || p_invite.tenant_id::text, 0));
  IF p_consent ->> 'sourceRevision' IS DISTINCT FROM
     app.gwg_guest_privacy_revision(app.gwg_guest_privacy_source(p_invite.tenant_id)) THEN
    PERFORM app.gwg_guest_conflict('CONSENT_DISPLAY');
  END IF;
  IF COALESCE(btrim(p_consent ->> 'signedByName') = ''
       OR btrim(p_consent ->> 'noticeSnapshot') = ''
       OR p_consent ->> 'displayRevision' !~ '^[a-f0-9]{64}$'
       OR jsonb_typeof(p_consent -> 'selections') <> 'object'
       OR jsonb_typeof(p_consent -> 'grantedCount') <> 'number', TRUE) THEN
    PERFORM app.gwg_guest_conflict('REFERENCES');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'privacy.client_consent:' || p_invite.client_id::text, 0));
  INSERT INTO public.client_consent (
    tenant_id, client_id, notice_version, notice_snapshot, consents, source, signed_by_name, note)
  VALUES (
    p_invite.tenant_id, p_invite.client_id, v_fassung, p_consent ->> 'noticeSnapshot',
    p_consent -> 'selections', 'PORTAL', p_consent ->> 'signedByName',
    'Über GwG-Onboarding-Portal erteilt')
  RETURNING id INTO v_einwilligung;
  PERFORM app.audit_append_guest(
    'privacy.consent.grant', 'client_consent', v_einwilligung::text, NULL,
    jsonb_build_object(
      'clientId', p_invite.client_id, 'noticeVersion', v_fassung,
      'grantedCount', p_consent -> 'grantedCount', 'signedByName', p_consent -> 'signedByName',
      'source', 'PORTAL', 'displayRevision', p_consent -> 'displayRevision'));
END;
$function$;

-- Führt die Einreichung aus. Die Einladung ist gesperrt, gehört zum Token und gilt noch. Liefert
-- den Fehler, wenn nur der Hinweis an die Kanzlei scheiterte; sonst NULL.
CREATE FUNCTION app.gwg_guest_apply_submission(
  p_invite public.gwg_onboarding_invite,
  p_submission jsonb,
  p_ip inet,
  p_user_agent text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_jetzt TIMESTAMP(3) := clock_timestamp() AT TIME ZONE 'UTC';
  v_mandant public.client;
  v_ersetzte_einladungen INTEGER;
  v_entwurf INTEGER;
  v_pruefung UUID := p_invite.gwg_check_id;
  v_beendet INTEGER := 0;
  v_deaktiviert BOOLEAN := FALSE;
  v_vorher JSONB;
  v_nachher JSONB := p_submission -> 'master';
  v_geaendert TEXT[];
  v_berechtigte public.gwg_beneficial_owner[];
  v_vertretungen public.gwg_representative[];
  v_nachweise public.gwg_id_document[];
  v_personen JSONB;
  v_abgeloest INTEGER;
  v_hinweisfehler TEXT;
BEGIN
  -- Einmaligkeit zuerst: Von zwei gleichzeitigen Einreichungen findet die zweite die Einladung
  -- nicht mehr offen vor.
  UPDATE public.gwg_onboarding_invite einladung
     SET status = 'SUBMITTED', submitted_at = v_jetzt, submitted_ip = p_ip,
         submitted_ua = p_user_agent, updated_at = v_jetzt
   WHERE einladung.id = p_invite.id;
  UPDATE public.gwg_onboarding_invite einladung
     SET status = 'CANCELLED', cancelled_at = v_jetzt, cancelled_by_staff = NULL, token_hash = '',
         updated_at = v_jetzt
   WHERE einladung.tenant_id = p_invite.tenant_id
     AND einladung.client_id = p_invite.client_id
     AND einladung.id <> p_invite.id
     AND einladung.status IN ('PENDING', 'STARTED');
  GET DIAGNOSTICS v_ersetzte_einladungen = ROW_COUNT;

  -- Ein neuerer Zwischenstand eines anderen Geräts geht vor. Einen, den die Anwendung nicht mehr
  -- lesen kann, hat niemand geladen; er zählt als keiner.
  SELECT entwurf.revision INTO v_entwurf
    FROM public.gwg_onboarding_draft entwurf WHERE entwurf.invite_id = p_invite.id;
  IF v_entwurf = (p_submission ->> 'ignoredDraftRevision')::integer THEN v_entwurf := 0; END IF;
  IF COALESCE(v_entwurf, 0) IS DISTINCT FROM (p_submission ->> 'draftRevision')::integer THEN
    PERFORM app.gwg_guest_conflict('DRAFT');
  END IF;

  SELECT * INTO STRICT v_mandant FROM public.client mandant
   WHERE mandant.id = p_invite.client_id AND mandant.tenant_id = p_invite.tenant_id;
  PERFORM app.gwg_guest_check_references(p_invite, v_mandant.kind, p_submission);

  IF v_pruefung IS NULL THEN
    SELECT neu.check_id, neu.invalidated_checks, neu.client_deactivated
      INTO v_pruefung, v_beendet, v_deaktiviert
      FROM app.gwg_guest_start_review(p_invite) neu;
  END IF;
  UPDATE public.gwg_check pruefung
     SET risk_level = NULL, risk_score = NULL, risk_answers = NULL, risk_breakdown = NULL,
         no_register_entry = CASE WHEN v_mandant.kind = 'NATPERS' THEN pruefung.no_register_entry
                                  ELSE (p_submission -> 'noRegisterEntry')::boolean END,
         updated_at = v_jetzt
   WHERE pruefung.id = v_pruefung;

  v_vorher := jsonb_build_object(
    'name', v_mandant.name, 'street', v_mandant.street, 'postalCode', v_mandant.postal_code,
    'city', v_mandant.city, 'countryIso', v_mandant.country_iso);
  v_geaendert := app.gwg_changed_master_data(v_vorher, v_nachher);
  IF cardinality(v_geaendert) > 0 THEN
    UPDATE public.client mandant
       SET name = v_nachher ->> 'name',
           street = v_nachher ->> 'street',
           postal_code = v_nachher ->> 'postalCode',
           city = v_nachher ->> 'city',
           country_iso = v_nachher ->> 'countryIso',
           updated_at = v_jetzt
     WHERE mandant.id = p_invite.client_id;
  END IF;

  -- Der Bestand der gebundenen Prüfung, bevor die Personen ersetzt werden.
  SELECT COALESCE(array_agg(person), '{}') INTO v_berechtigte
    FROM public.gwg_beneficial_owner person WHERE person.gwg_check_id = p_invite.gwg_check_id;
  SELECT COALESCE(array_agg(vertretung), '{}') INTO v_vertretungen
    FROM public.gwg_representative vertretung WHERE vertretung.gwg_check_id = p_invite.gwg_check_id;
  SELECT array_agg(nachweis) INTO v_nachweise
    FROM public.gwg_id_document nachweis WHERE nachweis.gwg_check_id = p_invite.gwg_check_id;
  v_personen := app.gwg_guest_replace_people(
    v_pruefung, v_berechtigte, v_vertretungen, p_submission);
  PERFORM app.gwg_guest_file_documents(p_invite, v_personen, p_submission -> 'extraDocuments');
  v_abgeloest := app.gwg_guest_save_evidence(
    p_invite, v_pruefung, v_nachweise, v_berechtigte, v_vertretungen, v_personen,
    v_mandant.name, p_submission);

  -- Der Zwischenstand ist mit der Einreichung in die Prüfung übergegangen.
  UPDATE public.gwg_onboarding_invite einladung
     SET gwg_check_id = v_pruefung, updated_at = v_jetzt
   WHERE einladung.id = p_invite.id;
  DELETE FROM public.gwg_onboarding_draft entwurf WHERE entwurf.invite_id = p_invite.id;

  PERFORM app.audit_append_guest(
    'gwg.onboarding.submit', 'gwg_onboarding_invite', p_invite.id::text, v_vorher,
    v_nachher || jsonb_build_object(
      'changedFields', to_jsonb(v_geaendert),
      'ownerCount', jsonb_array_length(p_submission -> 'owners'),
      'representativeCount', jsonb_array_length(p_submission -> 'representatives'),
      'linkedRoleCount', (SELECT count(rolle ->> 'linkedOwnerLocalId')
                            FROM jsonb_array_elements(p_submission -> 'representatives') rolle),
      'reusedBoundDraft', p_invite.gwg_check_id IS NOT NULL,
      'replacedOwnerCount', cardinality(v_berechtigte),
      'replacedRepresentativeCount', cardinality(v_vertretungen),
      'supersededIdentityCount', v_abgeloest,
      'pepCount', (SELECT count(*) FROM jsonb_array_elements(p_submission -> 'owners') person
                    WHERE person -> 'isPep' = 'true'),
      'noRegisterEntry', p_submission -> 'noRegisterEntry',
      'gwgCheckId', v_pruefung,
      'supersededInviteCount', v_ersetzte_einladungen,
      'invalidatedChecks', v_beendet,
      'clientDeactivated', v_deaktiviert),
    p_ip, p_user_agent);
  IF cardinality(v_geaendert) > 0 THEN
    PERFORM app.audit_append_guest(
      'client.update.gwg_relevant', 'client', p_invite.client_id::text, v_vorher,
      v_nachher || jsonb_build_object('_changedFields', to_jsonb(v_geaendert),
                                      '_via', 'gwg_onboarding'),
      p_ip, p_user_agent);
  END IF;

  -- Scheitert nur der Hinweis, bleibt die Einreichung bestehen.
  BEGIN
    PERFORM app.gwg_guest_notify_submission(p_invite, v_nachher ->> 'name');
  EXCEPTION WHEN OTHERS THEN
    v_hinweisfehler := SQLSTATE || ': ' || SQLERRM;
  END;
  PERFORM app.gwg_guest_save_consent(p_invite, p_submission -> 'consent');
  RETURN v_hinweisfehler;
END;
$function$;

-- Reicht die Selbstauskunft ein, genau einmal und ganz oder gar nicht. `result` ist SUBMITTED,
-- STALE (gebundener Stand gilt nicht mehr, der Link ist entwertet), SUPERSEDED (neuere
-- Einladung), INVALID (nicht mehr offen) oder CONFLICT mit dem Kennwort in `code`.
CREATE FUNCTION app.gwg_guest_submit(
  p_submission jsonb,
  p_ip inet,
  p_user_agent text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_open_invite();
  v_hinweisfehler TEXT;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN '{"result": "INVALID"}'; END IF;
  IF octet_length(p_submission::text) > 2097152 THEN
    RAISE EXCEPTION 'Einreichung ist zu groß' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM app.gwg_guest_lock_lifecycle(v_einladung);
  IF v_einladung.id <> (
    SELECT einladung.id FROM public.gwg_onboarding_invite einladung
     WHERE einladung.tenant_id = v_einladung.tenant_id
       AND einladung.client_id = v_einladung.client_id
     ORDER BY einladung.created_at DESC, einladung.id DESC
     LIMIT 1) THEN
    RETURN '{"result": "SUPERSEDED"}';
  END IF;
  SELECT * INTO v_einladung
    FROM public.gwg_onboarding_invite einladung
   WHERE einladung.id = v_einladung.id
     AND einladung.token_hash = app.current_gwg_token_hash()
     AND einladung.status IN ('PENDING', 'STARTED')
     AND einladung.expires_at > clock_timestamp() AT TIME ZONE 'UTC'
     FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"result": "INVALID"}'; END IF;
  IF NOT app.gwg_guest_binding_is_current(v_einladung) THEN
    PERFORM app.gwg_guest_cancel_stale(v_einladung.id);
    RETURN '{"result": "STALE"}';
  END IF;

  BEGIN
    v_hinweisfehler := app.gwg_guest_apply_submission(
      v_einladung, p_submission, p_ip, p_user_agent);
    -- Sonst liefe diese Prüfung erst beim Commit und sähe nur die Kanzlei, die der Aufrufer nennt.
    SET CONSTRAINTS public.gwg_document_set_consistency IMMEDIATE;
  EXCEPTION WHEN SQLSTATE 'GW001' THEN
    RETURN jsonb_build_object('result', 'CONFLICT', 'code', SQLERRM);
  END;
  RETURN jsonb_build_object('result', 'SUBMITTED', 'inviteId', v_einladung.id,
                            'notificationError', v_hinweisfehler);
END;
$function$;

REVOKE ALL ON FUNCTION
  app.gwg_guest_conflict(text),
  app.gwg_distinct_views(jsonb, jsonb),
  app.gwg_guest_check_references(public.gwg_onboarding_invite, public.client_kind, jsonb),
  app.gwg_guest_start_review(public.gwg_onboarding_invite),
  app.gwg_changed_master_data(jsonb, jsonb),
  app.gwg_guest_replace_people(
    uuid, public.gwg_beneficial_owner[], public.gwg_representative[], jsonb),
  app.gwg_guest_previous_identities(
    public.gwg_id_document[], public.gwg_beneficial_owner[], public.gwg_representative[], jsonb,
    text),
  app.gwg_guest_check_views(public.gwg_onboarding_invite, uuid, jsonb, jsonb),
  app.gwg_guest_save_identity(
    public.gwg_onboarding_invite, uuid, public.gwg_id_document[], jsonb, uuid, jsonb),
  app.gwg_guest_keep_previous(
    public.gwg_onboarding_invite, public.gwg_id_document[], jsonb, uuid, uuid[]),
  app.gwg_guest_file_documents(public.gwg_onboarding_invite, jsonb, jsonb),
  app.gwg_guest_save_evidence(
    public.gwg_onboarding_invite, uuid, public.gwg_id_document[], public.gwg_beneficial_owner[],
    public.gwg_representative[], jsonb, text, jsonb),
  app.gwg_guest_notify_submission(public.gwg_onboarding_invite, text),
  app.gwg_guest_save_consent(public.gwg_onboarding_invite, jsonb),
  app.gwg_guest_apply_submission(public.gwg_onboarding_invite, jsonb, inet, text),
  app.gwg_guest_submit(jsonb, inet, text)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.gwg_guest_submit(jsonb, inet, text)
TO taxtronik_app, taxtronik_owner, taxtronik_portal;

COMMIT;
