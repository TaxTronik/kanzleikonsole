-- GWG-SELF-ONBOARDING-001, ACCESS-TENANT-RLS-001: Selbstauskunft als Gast der Datenbank.
--
-- Wer den Link einer GwG-Einladung öffnet, hat kein Konto. Bisher las und schrieb die Anwendung
-- für ihn als Eigentümer oder SYSTEM. Künftig nennt sie nur den Hash des Tokens
-- (app.current_gwg_token_hash); Einladung, Kanzlei und Mandant bestimmt die Datenbank bei jedem
-- Schritt neu.
--
-- Funktionen statt Policies: Zeilenrechte würden dem Gast ganze Zeilen öffnen, also auch Notizen,
-- Bestätigungen und Risikobewertung der Kanzlei, und die Einreichung muss Bestand
-- zusammenführen, den er nicht sehen darf. Jede Funktion gibt nur aus, was das Formular zeigt.
--
-- Wer der Aufrufer sein will, gilt in diesen Funktionen nicht: Sobald die Einladung feststeht,
-- setzt app.guest_context deren Kanzlei und den Gast.
BEGIN;

-- Merker öffnen Schutztrigger für eine bestimmte Funktion und prüfen dazu nur deren Eigentümer.
-- Der gehört auch anderen Funktionen: Was der Aufrufer gesetzt hat, darf in ihnen nicht gelten.
CREATE FUNCTION app.clear_guard_markers() RETURNS void
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM set_config(merker, '', TRUE)
     FROM unnest(ARRAY[
       'app.gwg_destroy_check_id', 'app.gwg_destroy_document_id', 'app.gwg_discard_document_id',
       'app.gwg_invite_revision_cutover_id',
       'app.portal_inbox_reject_document_id', 'app.tax_deadline_notification_purge',
       'app.tax_notice_deadline_reassessment_id']) merker;
END;
$function$;

-- Kontext eines Gastes für den Rest der Transaktion, ohne alles, was der Aufrufer genannt hat.
-- Als Aufruf und nicht als SET der Funktion: Deren Vorgaben verlangen beim Anlegen das Recht an
-- jedem Parameter, das die Rolle der Rücksicherungsprobe nicht hat (BACKUP-DRILL-INTEGRITY-001).
CREATE FUNCTION app.guest_context(p_tenant_id uuid) RETURNS void
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM app.clear_guard_markers(),
          set_config('app.portal_session', '', TRUE),
          set_config('app.current_tenant_id', p_tenant_id::text, TRUE),
          set_config('app.current_actor_id', '', TRUE),
          set_config('app.current_actor_type', 'PORTAL_GAST', TRUE);
END;
$function$;

CREATE FUNCTION app.current_gwg_token_hash() RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN wert ~ '^[a-f0-9]{64}$' THEN wert END
    FROM (SELECT current_setting('app.current_gwg_token_hash', TRUE)) AS token(wert)
$function$;

-- Name für den Vergleich wie isSamePersonName (server/gwg/identity-subject.ts): Schreibweise und
-- Leerraum unterscheiden keine Personen. Leerraum wie \s in JavaScript, unabhängig von der
-- Sortierfolge der Datenbank.
CREATE FUNCTION app.gwg_person_name(p_name text) RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT btrim(regexp_replace(normalize(p_name, NFKC),
    '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g'))
$function$;

CREATE FUNCTION app.gwg_same_person_name(p_left text, p_right text) RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT lower(app.gwg_person_name(p_left) COLLATE pg_catalog."de-DE-x-icu")
       = lower(app.gwg_person_name(p_right) COLLATE pg_catalog."de-DE-x-icu")
$function$;

-- Ausschnitt einer Ausweisseite wie IdentityViewportSchema (lib/gwg/identity-viewport.ts), auf
-- die bekannten Felder beschränkt; NULL, wenn er ungültig ist.
CREATE FUNCTION app.gwg_viewport(p_view jsonb) RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_x DOUBLE PRECISION;
  v_y DOUBLE PRECISION;
  v_breite DOUBLE PRECISION;
  v_hoehe DOUBLE PRECISION;
  v_seite NUMERIC;
BEGIN
  IF jsonb_typeof(p_view) IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM unnest(ARRAY['page', 'x', 'y', 'width', 'height', 'rotation']) feld
          WHERE jsonb_typeof(p_view -> feld) = 'number') <> 6
     OR COALESCE(p_view ->> 'side', '') NOT IN ('front', 'back')
     OR app.canonical_uuid_or_null(p_view ->> 'versionId') IS NULL THEN
    RETURN NULL;
  END IF;
  v_x := (p_view -> 'x')::double precision;
  v_y := (p_view -> 'y')::double precision;
  v_breite := (p_view -> 'width')::double precision;
  v_hoehe := (p_view -> 'height')::double precision;
  v_seite := (p_view -> 'page')::numeric;
  IF v_seite <> trunc(v_seite) OR v_seite NOT BETWEEN 1 AND 100
     OR v_x NOT BETWEEN 0 AND 1 OR v_y NOT BETWEEN 0 AND 1
     OR v_breite <= 0 OR v_breite > 1 OR v_hoehe <= 0 OR v_hoehe > 1
     OR v_x + v_breite > 1.000001 OR v_y + v_hoehe > 1.000001
     OR (p_view -> 'rotation')::numeric NOT IN (0, 90, 180, 270) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'side', p_view -> 'side', 'versionId', p_view -> 'versionId', 'page', p_view -> 'page',
    'x', p_view -> 'x', 'y', p_view -> 'y', 'width', p_view -> 'width',
    'height', p_view -> 'height', 'rotation', p_view -> 'rotation');
END;
$function$;

-- Gespeicherte Ansichten einer Datei; eine leere Liste, wenn eine davon ungültig ist.
CREATE FUNCTION app.gwg_viewports(p_views jsonb) RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN jsonb_typeof(p_views) = 'array' AND jsonb_array_length(p_views) BETWEEN 1 AND 2
      THEN (SELECT CASE WHEN bool_and(app.gwg_viewport(ansicht) IS NOT NULL)
                        THEN jsonb_agg(app.gwg_viewport(ansicht) ORDER BY folge)
                        ELSE '[]'::jsonb END
              FROM jsonb_array_elements(p_views) WITH ORDINALITY AS eintrag(ansicht, folge))
    ELSE '[]'::jsonb
  END
$function$;

CREATE FUNCTION app.gwg_is_personal_identity(p_type public.gwg_id_document_type) RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_type IN ('PERSONALAUSWEIS', 'REISEPASS')
$function$;

-- Vorder- und Rückseite, wie das Formular sie zeigt: zuerst nach gespeicherter Ansicht, dann nach
-- dem Vermerk am Nachweis, sonst nach der Kennung. Ein PDF kann beide enthalten.
CREATE FUNCTION app.gwg_identity_sides(p_rows public.gwg_id_document[])
RETURNS TABLE(front_id uuid, back_id uuid)
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH zeile AS (
    SELECT nachweis.id,
           app.gwg_viewports(nachweis.viewports) AS ansichten,
           lower(nachweis.notes COLLATE pg_catalog."und-x-icu") AS vermerk
      FROM unnest(p_rows) nachweis
  ), benannt AS (
    SELECT COALESCE(
             (SELECT id FROM zeile WHERE ansichten @> '[{"side": "front"}]' ORDER BY id LIMIT 1),
             (SELECT id FROM zeile WHERE vermerk LIKE '%vorder%' ORDER BY id LIMIT 1)) AS vorn,
           COALESCE(
             (SELECT id FROM zeile WHERE ansichten @> '[{"side": "back"}]' ORDER BY id LIMIT 1),
             (SELECT id FROM zeile WHERE vermerk LIKE '%rück%' ORDER BY id LIMIT 1)) AS hinten
  ), mit_vorn AS (
    SELECT COALESCE(vorn, (SELECT id FROM zeile WHERE id IS DISTINCT FROM hinten
                            ORDER BY id LIMIT 1)) AS vorn,
           hinten
      FROM benannt
  )
  SELECT vorn, COALESCE(hinten, (SELECT id FROM zeile WHERE id IS DISTINCT FROM vorn
                                  ORDER BY id LIMIT 1))
    FROM mit_vorn
$function$;

-- Gilt der Stand noch, an den die Einladung gebunden ist? Setzt ein laufendes Mandat voraus
-- (CLIENT-MANDATE-LIFECYCLE-001). Ohne Prüfung gebunden ist nur die echte Ersteinladung; sonst
-- muss die jüngste Prüfung der unveränderte, offene Entwurf der Einladung sein.
CREATE FUNCTION app.gwg_guest_binding_is_current(p_invite public.gwg_onboarding_invite)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_check public.gwg_check;
BEGIN
  PERFORM 1 FROM public.client mandant
    WHERE mandant.id = p_invite.client_id
      AND mandant.tenant_id = p_invite.tenant_id
      AND mandant.mandate_ended_at IS NULL
      AND mandant.anonymized_at IS NULL;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  SELECT * INTO v_check
    FROM public.gwg_check pruefung
   WHERE pruefung.tenant_id = p_invite.tenant_id
     AND pruefung.client_id = p_invite.client_id
   ORDER BY pruefung.created_at DESC, pruefung.id DESC
   LIMIT 1;

  IF p_invite.gwg_check_id IS NULL THEN
    RETURN v_check.id IS NULL
      AND p_invite.bound_check_revision IS NULL
      AND COALESCE(p_invite.bound_client_revision
                     = app.gwg_invite_client_revision(p_invite.client_id), FALSE);
  END IF;
  RETURN COALESCE(
    p_invite.bound_client_revision IS NULL
    AND v_check.id = p_invite.gwg_check_id
    AND v_check.status = 'DRAFT'
    AND v_check.verified_at IS NULL
    AND v_check.destroyed_at IS NULL
    AND p_invite.bound_check_revision IN (
      app.gwg_invite_check_revision(v_check.id, 'v3'),
      app.gwg_invite_check_revision(v_check.id, 'v2')), FALSE);
END;
$function$;

-- Offene, nicht abgelaufene Einladung zum Token des Kontexts; sonst eine leere Zeile. Eine
-- fällige schließt sie dabei.
CREATE FUNCTION app.gwg_guest_open_invite() RETURNS public.gwg_onboarding_invite
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite;
  v_jetzt TIMESTAMP := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  SELECT * INTO v_einladung
    FROM public.gwg_onboarding_invite einladung
   WHERE einladung.token_hash = app.current_gwg_token_hash()
     AND einladung.status IN ('PENDING', 'STARTED')
   LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM app.guest_context(v_einladung.tenant_id);

  IF v_einladung.expires_at <= v_jetzt THEN
    -- Nur solange sie noch offen ist: Eine parallele Einreichung bleibt eine Einreichung.
    UPDATE public.gwg_onboarding_invite einladung
       SET status = 'EXPIRED', updated_at = v_jetzt
     WHERE einladung.id = v_einladung.id
       AND einladung.status IN ('PENDING', 'STARTED')
       AND einladung.expires_at <= v_jetzt;
    RETURN NULL;
  END IF;
  RETURN v_einladung;
END;
$function$;

-- Entwertet einen Link, dessen gebundener Stand nicht mehr gilt.
CREATE FUNCTION app.gwg_guest_cancel_stale(p_invite_id uuid) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  UPDATE public.gwg_onboarding_invite einladung
     SET status = 'CANCELLED',
         cancelled_at = clock_timestamp() AT TIME ZONE 'UTC',
         cancelled_by_staff = NULL,
         token_hash = '',
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE einladung.id = p_invite_id
     AND einladung.status IN ('PENDING', 'STARTED')
$function$;

-- Dieselbe Sperre wie lockGwgCheckLifecycleTx (packages/gwg): vor der Zeile der Einladung.
CREATE FUNCTION app.gwg_guest_lock_lifecycle(p_invite public.gwg_onboarding_invite) RETURNS void
LANGUAGE sql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT pg_advisory_xact_lock(hashtextextended(
    'gwg-check-lifecycle:' || p_invite.tenant_id::text || ':' || p_invite.client_id::text, 0))
$function$;

-- Wie app.gwg_guest_open_invite, dazu gesperrt bis zum Ende der Transaktion und gegen den
-- gebundenen Stand geprüft. Damit wartet jeder Schritt des Gastes auf eine laufende Einreichung
-- oder Kanzleiänderung und umgekehrt.
CREATE FUNCTION app.gwg_guest_locked_invite() RETURNS public.gwg_onboarding_invite
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_open_invite();
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  PERFORM app.gwg_guest_lock_lifecycle(v_einladung);
  SELECT * INTO v_einladung
    FROM public.gwg_onboarding_invite einladung
   WHERE einladung.id = v_einladung.id
     AND einladung.token_hash = app.current_gwg_token_hash()
     AND einladung.status IN ('PENDING', 'STARTED')
     AND einladung.expires_at > clock_timestamp() AT TIME ZONE 'UTC'
     FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF NOT app.gwg_guest_binding_is_current(v_einladung) THEN
    PERFORM app.gwg_guest_cancel_stale(v_einladung.id);
    RETURN NULL;
  END IF;
  RETURN v_einladung;
END;
$function$;

-- Dateien, auf die sich der Gast beziehen darf: fertige Uploads dieser Einladung und aktuelle
-- Nachweise ihres Entwurfs. Abgelöste gehören nicht mehr zum Formular.
CREATE FUNCTION app.gwg_guest_document_ids(p_invite public.gwg_onboarding_invite)
RETURNS TABLE(document_id uuid, uploaded boolean, geprueft boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT dokument.id, TRUE, bool_or(fassung.scan_status = 'CLEAN')
    FROM public.document dokument
    JOIN public.document_version fassung ON fassung.document_id = dokument.id
   WHERE dokument.gwg_onboarding_invite_id = p_invite.id
     AND dokument.tenant_id = p_invite.tenant_id
     AND fassung.scan_status IN ('PENDING', 'CLEAN')
   GROUP BY dokument.id
  UNION ALL
  SELECT nachweis.document_id, FALSE, TRUE
    FROM public.gwg_id_document nachweis
   WHERE nachweis.gwg_check_id = p_invite.gwg_check_id
     AND nachweis.superseded_at IS NULL
     AND nachweis.document_id IS NOT NULL
$function$;

-- Ausweis einer Person im Formular. Mehrere aktuelle Ausweise oder mehr als zwei Dateien kann es
-- nicht zeigen; dann nennt `problem` den Grund (GWG-IDENTIFICATION-EVIDENCE-001).
CREATE FUNCTION app.gwg_guest_identity(p_rows public.gwg_id_document[]) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_anzahl INTEGER := COALESCE(cardinality(p_rows), 0);
  v_erste public.gwg_id_document;
  v_seiten RECORD;
BEGIN
  IF v_anzahl = 0 THEN RETURN jsonb_build_object('problem', NULL); END IF;
  IF (SELECT count(DISTINCT nachweis.document_set_id) FROM unnest(p_rows) nachweis) > 1 THEN
    RETURN jsonb_build_object('problem', 'MULTIPLE_SETS');
  ELSIF v_anzahl > 2 THEN
    RETURN jsonb_build_object('problem', 'TOO_MANY_FILES');
  END IF;
  SELECT * INTO v_erste FROM unnest(p_rows) nachweis ORDER BY nachweis.id LIMIT 1;
  SELECT * INTO v_seiten FROM app.gwg_identity_sides(p_rows);
  RETURN jsonb_build_object(
    'problem', NULL,
    'type', v_erste.type,
    'number', v_erste.number,
    'issuedBy', v_erste.issued_by,
    'issueDate', v_erste.issue_date,
    'expiryDate', v_erste.expiry_date
  ) || COALESCE((
    SELECT jsonb_object_agg(seite.name, jsonb_build_object(
             'documentId', dokument.id,
             'fileName', dokument.title,
             'viewports', nachweis.viewports,
             'versionId', CASE WHEN fassung.scan_status = 'CLEAN'
                                AND fassung.scan_completed_at IS NOT NULL
                                AND COALESCE(fassung.storage_version_id, '') <> ''
                               THEN fassung.id END))
      FROM (VALUES ('front', v_seiten.front_id), ('back', v_seiten.back_id)) seite(name, id)
      JOIN unnest(p_rows) nachweis ON nachweis.id = seite.id
      JOIN public.document dokument ON dokument.id = nachweis.document_id
      LEFT JOIN LATERAL (
        SELECT * FROM public.document_version version
         WHERE version.document_id = dokument.id
         ORDER BY version.version_no DESC
         LIMIT 1
      ) fassung ON TRUE), '{}'::jsonb);
END;
$function$;

-- Vorbelegung des Formulars aus dem Entwurf der Einladung. Von den Notizen der Kanzlei nur die
-- Anteilsangabe, die der Mandant selbst gemacht hat (GWG-BENEFICIAL-OWNERS-001).
CREATE FUNCTION app.gwg_guest_form(p_invite public.gwg_onboarding_invite) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_mandant public.client;
  v_nachweise public.gwg_id_document[];
  v_selbst UUID;
BEGIN
  IF p_invite.gwg_check_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO STRICT v_mandant FROM public.client mandant WHERE mandant.id = p_invite.client_id;
  SELECT array_agg(nachweis ORDER BY nachweis.id) INTO v_nachweise
    FROM public.gwg_id_document nachweis
   WHERE nachweis.gwg_check_id = p_invite.gwg_check_id AND nachweis.superseded_at IS NULL;

  -- Den Ausweis eines natürlichen Mandanten ordnet die Kanzlei ihm selbst zu; im Formular steht
  -- er bei der einen Person, die wie er heißt. Bei mehreren bleibt es offen.
  IF v_mandant.kind = 'NATPERS' THEN
    SELECT CASE WHEN count(*) = 1 THEN min(person.id::text)::uuid END INTO v_selbst
      FROM public.gwg_beneficial_owner person
     WHERE person.gwg_check_id = p_invite.gwg_check_id
       AND app.gwg_same_person_name(v_mandant.name, person.full_name);
  END IF;

  RETURN jsonb_build_object(
    'checkId', p_invite.gwg_check_id,
    'noRegisterEntry', (SELECT pruefung.no_register_entry FROM public.gwg_check pruefung
                         WHERE pruefung.id = p_invite.gwg_check_id),
    -- In der Folge der Erfassung; gemeinsam angelegte tragen dieselbe Zeit.
    'owners', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', person.id,
               'fullName', person.full_name,
               'birthDate', person.birth_date,
               'birthPlace', person.birth_place,
               'nationality', person.nationality,
               'residence', person.residence,
               'ownershipPct', person.ownership_pct::text,
               'shareNote', substring(person.notes FROM '(?n)^Anteil:([^\n]*)$'),
               'isPep', person.is_pep,
               'identity', app.gwg_guest_identity(ARRAY(
                 SELECT nachweis FROM unnest(v_nachweise) nachweis
                  WHERE app.gwg_is_personal_identity(nachweis.type)
                    AND (nachweis.beneficial_owner_subject_id = person.id
                      OR nachweis.representative_subject_id IN (
                           SELECT vertretung.id FROM public.gwg_representative vertretung
                            WHERE vertretung.gwg_check_id = p_invite.gwg_check_id
                              AND vertretung.linked_beneficial_owner_id = person.id)
                      OR (person.id = v_selbst
                          AND nachweis.natural_client_subject_id = v_mandant.id)))))
               ORDER BY person.created_at, person.ctid)
        FROM public.gwg_beneficial_owner person
       WHERE person.gwg_check_id = p_invite.gwg_check_id), '[]'::jsonb),
    'representatives', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', vertretung.id,
               'fullName', vertretung.full_name,
               'linkedOwnerId', vertretung.linked_beneficial_owner_id,
               'identity', CASE WHEN vertretung.linked_beneficial_owner_id IS NULL
                 THEN app.gwg_guest_identity(ARRAY(
                   SELECT nachweis FROM unnest(v_nachweise) nachweis
                    WHERE app.gwg_is_personal_identity(nachweis.type)
                      AND nachweis.representative_subject_id = vertretung.id)) END)
               ORDER BY vertretung.position, vertretung.id)
        FROM public.gwg_representative vertretung
       WHERE vertretung.gwg_check_id = p_invite.gwg_check_id), '[]'::jsonb),
    'extraDocuments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'documentId', dokument.id, 'fileName', dokument.title, 'type', nachweis.type)
               ORDER BY nachweis.id)
        FROM unnest(v_nachweise) nachweis
        JOIN public.document dokument ON dokument.id = nachweis.document_id
       WHERE NOT app.gwg_is_personal_identity(nachweis.type)), '[]'::jsonb));
END;
$function$;

-- Öffnet den Link: Mandant und Vorbelegung des Formulars. NULL für jeden nicht nutzbaren Link.
CREATE FUNCTION app.gwg_guest_open() RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_formular JSONB;
  v_problem TEXT;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  v_formular := app.gwg_guest_form(v_einladung);
  SELECT person #>> '{identity,problem}' INTO v_problem
    FROM jsonb_array_elements(
      (v_formular -> 'owners') || (v_formular -> 'representatives')) person
   WHERE person #>> '{identity,problem}' IS NOT NULL
   LIMIT 1;
  -- Welcher Ausweis gilt, legt die Kanzlei fest, nicht das Formular.
  IF v_problem IS NOT NULL THEN
    RETURN jsonb_build_object('inviteId', v_einladung.id, 'problem', v_problem);
  END IF;

  IF v_einladung.status = 'PENDING' THEN
    UPDATE public.gwg_onboarding_invite einladung
       SET status = 'STARTED', updated_at = clock_timestamp() AT TIME ZONE 'UTC'
     WHERE einladung.id = v_einladung.id;
  END IF;
  RETURN (
    SELECT jsonb_build_object(
             'inviteId', v_einladung.id,
             'inviteName', v_einladung.invite_name,
             'client', jsonb_build_object(
               'id', mandant.id, 'name', mandant.name, 'kind', mandant.kind,
               'street', mandant.street, 'postalCode', mandant.postal_code,
               'city', mandant.city, 'countryIso', mandant.country_iso),
             'uploadIds', (
               SELECT COALESCE(jsonb_agg(datei.document_id), '[]'::jsonb)
                 FROM app.gwg_guest_document_ids(v_einladung) datei WHERE datei.uploaded),
             'form', v_formular)
      FROM public.client mandant
     WHERE mandant.id = v_einladung.client_id);
END;
$function$;

-- Kennungen für Vorprüfung, Ablagepfad und Serverlog; keine Angaben des Mandanten. Mit
-- p_check_binding zusätzlich gesperrt und gegen den gebundenen Stand geprüft.
CREATE FUNCTION app.gwg_guest_invite(p_check_binding boolean) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite;
BEGIN
  IF COALESCE(p_check_binding, TRUE) THEN
    v_einladung := app.gwg_guest_locked_invite();
  ELSE
    v_einladung := app.gwg_guest_open_invite();
  END IF;
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'inviteId', v_einladung.id,
    'tenantId', v_einladung.tenant_id,
    'clientId', v_einladung.client_id,
    'clientKind', (SELECT mandant.kind FROM public.client mandant
                    WHERE mandant.id = v_einladung.client_id),
    'documentIds', (SELECT COALESCE(jsonb_agg(DISTINCT datei.document_id), '[]'::jsonb)
                      FROM app.gwg_guest_document_ids(v_einladung) datei WHERE datei.geprueft),
    'pendingDocumentIds', (SELECT COALESCE(jsonb_agg(datei.document_id), '[]'::jsonb)
                      FROM app.gwg_guest_document_ids(v_einladung) datei
                     WHERE NOT datei.geprueft));
END;
$function$;

-- Woraus Datenschutzhinweis und Einwilligungen gerendert werden: Einstellungen der Kanzlei, ihr
-- Name und die Dienstleister, die Hinweis oder Katalog nennen.
CREATE FUNCTION app.gwg_guest_privacy_source(p_tenant_id uuid) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  WITH einstellung AS (
    SELECT wert.key,
           CASE WHEN wert.key = 'branding'
                THEN jsonb_build_object('displayName', wert.value -> 'displayName')
                ELSE wert.value END AS value
      FROM public.tenant_setting wert
     WHERE wert.tenant_id = p_tenant_id
       AND wert.key IN ('privacy.notice', 'privacy.consent_options', 'branding')
  )
  SELECT jsonb_build_object(
    'tenantName', (SELECT kanzlei.name FROM public.tenant kanzlei WHERE kanzlei.id = p_tenant_id),
    'settings', (SELECT COALESCE(jsonb_object_agg(einstellung.key, einstellung.value), '{}'::jsonb)
                   FROM einstellung),
    'recipients', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'name', anbieter.name, 'category', anbieter.category)
               ORDER BY anbieter.name, anbieter.id), '[]'::jsonb)
        FROM public.service_provider anbieter
       WHERE anbieter.tenant_id = p_tenant_id AND anbieter.has_data_access),
    'optionProviders', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', anbieter.id, 'name', anbieter.name, 'category', anbieter.category,
               'hasDataAccess', anbieter.has_data_access,
               'contractFromDate', anbieter.contract_from_date,
               'contractToDate', anbieter.contract_to_date) ORDER BY anbieter.id), '[]'::jsonb)
        FROM public.service_provider anbieter
        JOIN einstellung ON einstellung.key = 'privacy.consent_options'
       WHERE anbieter.tenant_id = p_tenant_id
         AND jsonb_path_exists(einstellung.value, '$.options[*].serviceProviderId ? (@ == $id)',
                               jsonb_build_object('id', anbieter.id))))
$function$;

CREATE FUNCTION app.gwg_guest_privacy_revision(p_source jsonb) RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT encode(sha256(convert_to(p_source::text, 'UTF8')), 'hex')
$function$;

CREATE FUNCTION app.gwg_guest_privacy() RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_open_invite();
  v_quelle JSONB;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  v_quelle := app.gwg_guest_privacy_source(v_einladung.tenant_id);
  RETURN v_quelle || jsonb_build_object('revision', app.gwg_guest_privacy_revision(v_quelle));
END;
$function$;

-- Gespeicherter Zwischenstand der Einladung oder NULL. Ob er gültig ist, prüft die Anwendung.
CREATE FUNCTION app.gwg_guest_draft() RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_open_invite();
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  RETURN (
    SELECT jsonb_build_object(
             'revision', entwurf.revision,
             'updatedAt', app.snapshot_instant(entwurf.updated_at),
             'payload', entwurf.payload)
      FROM public.gwg_onboarding_draft entwurf
     WHERE entwurf.invite_id = v_einladung.id);
END;
$function$;

-- Speichert den Zwischenstand, wenn er auf p_expected aufbaut (0 = noch keiner). Sonst bleibt der
-- gespeicherte unverändert und kommt zum Vergleich zurück; ob er zählt, entscheidet die
-- Anwendung unter derselben Sperre. NULL, wenn die Einladung nicht mehr offen ist.
CREATE FUNCTION app.gwg_guest_draft_save(p_expected integer, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite := app.gwg_guest_locked_invite();
  v_zeit TIMESTAMPTZ := date_trunc('milliseconds', clock_timestamp());
  v_entwurf public.gwg_onboarding_draft;
BEGIN
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  IF p_expected = 0 THEN
    INSERT INTO public.gwg_onboarding_draft AS entwurf
           (invite_id, tenant_id, payload, revision, updated_at)
    VALUES (v_einladung.id, v_einladung.tenant_id, p_payload, 1, v_zeit)
    ON CONFLICT (invite_id) DO NOTHING
    RETURNING * INTO v_entwurf;
  ELSE
    UPDATE public.gwg_onboarding_draft entwurf
       SET payload = p_payload, revision = entwurf.revision + 1, updated_at = v_zeit
     WHERE entwurf.invite_id = v_einladung.id AND entwurf.revision = p_expected
    RETURNING * INTO v_entwurf;
  END IF;
  IF v_entwurf.invite_id IS NOT NULL THEN
    RETURN jsonb_build_object('saved', TRUE, 'revision', v_entwurf.revision,
                              'updatedAt', app.snapshot_instant(v_entwurf.updated_at));
  END IF;
  SELECT * INTO v_entwurf FROM public.gwg_onboarding_draft entwurf
   WHERE entwurf.invite_id = v_einladung.id;
  RETURN jsonb_build_object('saved', FALSE, 'revision', COALESCE(v_entwurf.revision, 0),
                            'updatedAt', app.snapshot_instant(v_entwurf.updated_at),
                            'payload', v_entwurf.payload);
END;
$function$;

REVOKE ALL ON FUNCTION
  app.clear_guard_markers(),
  app.guest_context(uuid),
  app.current_gwg_token_hash(),
  app.gwg_person_name(text),
  app.gwg_same_person_name(text, text),
  app.gwg_viewport(jsonb),
  app.gwg_viewports(jsonb),
  app.gwg_is_personal_identity(public.gwg_id_document_type),
  app.gwg_identity_sides(public.gwg_id_document[]),
  app.gwg_guest_binding_is_current(public.gwg_onboarding_invite),
  app.gwg_guest_open_invite(),
  app.gwg_guest_cancel_stale(uuid),
  app.gwg_guest_lock_lifecycle(public.gwg_onboarding_invite),
  app.gwg_guest_locked_invite(),
  app.gwg_guest_document_ids(public.gwg_onboarding_invite),
  app.gwg_guest_identity(public.gwg_id_document[]),
  app.gwg_guest_form(public.gwg_onboarding_invite),
  app.gwg_guest_privacy_source(uuid),
  app.gwg_guest_privacy_revision(jsonb),
  app.gwg_guest_open(),
  app.gwg_guest_invite(boolean),
  app.gwg_guest_privacy(),
  app.gwg_guest_draft(),
  app.gwg_guest_draft_save(integer, jsonb)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.gwg_guest_open(),
  app.gwg_guest_invite(boolean),
  app.gwg_guest_privacy(),
  app.gwg_guest_draft(),
  app.gwg_guest_draft_save(integer, jsonb)
TO taxtronik_app, taxtronik_owner, taxtronik_portal;

COMMIT;
