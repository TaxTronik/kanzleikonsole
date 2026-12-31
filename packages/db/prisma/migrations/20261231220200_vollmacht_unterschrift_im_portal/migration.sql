-- POA-SIGNING-CONFIRMATION-001, POA-LIFECYCLE-001, AUDIT-HASH-CHAIN-001,
-- ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-TENANT-RLS-001: Unterschrift mit Code.
--
-- Zähler, Vergleich, Statuswechsel, Protokoll und Hinweis liegen in der Datenbank. Der Prozess
-- meldet eine Eingabe erst an (poa_signing_submit_code) und erfährt in einer zweiten Transaktion
-- das Ergebnis (poa_signing_complete). In einem Schritt könnte ein übernommener Portalprozess
-- vergleichen lassen und danach zurückrollen; der Zähler stünde wieder bei null, und er dürfte
-- beliebig oft raten.
BEGIN;

-- Hinweis POA_SIGNED: an die anlegende Person, ersatzweise an die Betreuenden, die Leitung oder
-- alle Berechtigten (NULL). Bei ausgeschaltetem Vollmachtsmodul entfällt er, die verlinkte Seite
-- ist dann gesperrt. Verlangt die Kanzlei der Vollmacht im Kontext.
CREATE FUNCTION app.poa_signing_notify(p_poa public.power_of_attorney)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_empfaenger uuid[];
  v_stand jsonb := p_poa.signing_content_snapshot::jsonb;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.tenant_setting einstellung
     WHERE einstellung.tenant_id = p_poa.tenant_id
       AND einstellung.key = 'modules'
       AND einstellung.value ->> 'poaMode' = 'OFF') THEN
    RETURN;
  END IF;

  IF app.notification_recipient_has_access(
       p_poa.tenant_id, p_poa.created_by_staff, p_poa.client_id) THEN
    v_empfaenger := ARRAY[p_poa.created_by_staff];
  ELSE
    SELECT array_agg(DISTINCT zustaendig.staff_id) INTO v_empfaenger
      FROM public.client_responsibility zustaendig
     WHERE zustaendig.tenant_id = p_poa.tenant_id
       AND zustaendig.client_id = p_poa.client_id
       AND zustaendig.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
       AND app.notification_recipient_has_access(
             p_poa.tenant_id, zustaendig.staff_id, p_poa.client_id);
    IF v_empfaenger IS NULL THEN
      SELECT array_agg(leitung.staff_id) INTO v_empfaenger
        FROM app.client_management_recipients(p_poa.client_id) leitung;
    END IF;
  END IF;

  INSERT INTO public.notification (
    tenant_id, client_id, staff_id, kind, title, body, href, resource_type, resource_id,
    created_at
  )
  SELECT p_poa.tenant_id, p_poa.client_id, empfaenger, 'POA_SIGNED',
         'Vollmacht „' || (v_stand ->> 'subject') || '" wurde unterschrieben',
         (v_stand ->> 'signerName') || ' (' || (v_stand ->> 'signerEmail')
           || ') hat soeben unterzeichnet.',
         '/staff/poa/' || p_poa.id::text, 'power_of_attorney', p_poa.id::text,
         clock_timestamp() AT TIME ZONE 'UTC'
    FROM unnest(COALESCE(v_empfaenger, ARRAY[NULL::uuid])) empfaenger;
END;
$function$;

-- Zuletzt übernommene Anforderung zum Link; zu ihr gehört der Code an der Vollmacht.
CREATE FUNCTION app.poa_signing_active_request(p_token_hash text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT anforderung.id
    FROM public.poa_signing_code anforderung
   WHERE anforderung.token_hash = p_token_hash AND anforderung.issued_at IS NOT NULL
   ORDER BY anforderung.issued_at DESC
   LIMIT 1
$function$;

-- Erster Schritt: die Eingabe zählen, bevor jemand erfährt, ob sie stimmt. Höchstens fünf je
-- Code und fünfzehn je Link. Ergebnis ist die Kennung der Vollmacht für das Protokoll des
-- Prozesses; NULL heißt, dass nichts gezählt wurde.
CREATE FUNCTION app.poa_signing_submit_code(p_token_hash text, p_code_hash text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_vollmacht public.power_of_attorney;
BEGIN
  IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  SELECT * INTO v_vollmacht FROM app.poa_signing_lock(p_token_hash);
  -- Ein abgelaufener Code zählt nicht als Fehlversuch.
  IF NOT FOUND
     OR v_vollmacht.signing_otp_hash IS NULL
     OR v_vollmacht.signing_otp_expires_at IS NULL
     OR v_vollmacht.signing_otp_expires_at <= clock_timestamp() AT TIME ZONE 'UTC'
     OR v_vollmacht.signing_otp_attempts >= 5
     OR v_vollmacht.signing_otp_attempts_total >= 15 THEN
    RETURN NULL;
  END IF;

  UPDATE public.poa_signing_code anforderung
     SET attempt_hashes = attempt_hashes || p_code_hash,
         attempt_transactions = attempt_transactions || pg_current_xact_id()::text::bigint
   WHERE anforderung.id = app.poa_signing_active_request(p_token_hash);
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.power_of_attorney vollmacht
     SET signing_otp_attempts = vollmacht.signing_otp_attempts + 1,
         signing_otp_attempts_total = vollmacht.signing_otp_attempts_total + 1,
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE vollmacht.id = v_vollmacht.id;
  RETURN v_vollmacht.id;
END;
$function$;

-- Zweiter Schritt: vergleichen und abschließen. Verlangt eine gezählte Eingabe desselben Codes
-- aus einer anderen Transaktion. Sichtbar ist sie nur, wenn diese festgeschrieben ist; damit
-- bleibt der Versuch gezählt, was der Aufrufer danach auch tut. Alles, was der Eintrag im
-- Protokoll nennt, liest die Funktion selbst; nur IP-Adresse und Browser meldet der Prozess.
--
-- Der Kontext des Aufrufers gilt hier nicht: Die Kanzlei bestimmt der Link.
CREATE FUNCTION app.poa_signing_complete(
  p_token_hash text,
  p_code_hash text,
  p_consent boolean,
  p_ip inet,
  p_user_agent text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
SET timezone TO 'UTC'
AS $function$
DECLARE
  v_vollmacht public.power_of_attorney;
  v_stand jsonb;
  v_zeitpunkt timestamptz;
  v_browser text := left(p_user_agent, 500);
BEGIN
  IF p_code_hash IS NULL OR p_consent IS NOT TRUE THEN RETURN FALSE; END IF;
  SELECT * INTO v_vollmacht FROM app.poa_signing_lock(p_token_hash);
  IF NOT FOUND THEN RETURN FALSE; END IF;
  PERFORM app.guest_context(v_vollmacht.tenant_id);
  v_zeitpunkt := date_trunc('milliseconds', clock_timestamp());

  IF v_vollmacht.signing_otp_hash IS NULL
     OR v_vollmacht.signing_otp_expires_at IS NULL
     OR v_vollmacht.signing_otp_expires_at <= v_zeitpunkt AT TIME ZONE 'UTC'
     OR NOT EXISTS (
       SELECT 1
         FROM public.poa_signing_code anforderung
        CROSS JOIN LATERAL unnest(anforderung.attempt_hashes, anforderung.attempt_transactions)
              AS eingabe(code_hash, transaktion)
        WHERE anforderung.id = app.poa_signing_active_request(p_token_hash)
          AND eingabe.code_hash = p_code_hash
          AND eingabe.transaktion <> pg_current_xact_id()::text::bigint) THEN
    RETURN FALSE;
  END IF;

  IF v_vollmacht.signing_otp_hash IS DISTINCT FROM
     app.poa_signing_code_hash(app.poa_signing_active_request(p_token_hash), p_code_hash) THEN
    -- Verbraucht: Der Link öffnet danach nichts mehr, die Kanzlei muss neu versenden.
    IF v_vollmacht.signing_otp_attempts >= 5 OR v_vollmacht.signing_otp_attempts_total >= 15 THEN
      UPDATE public.power_of_attorney vollmacht
         SET signing_token_hash = NULL,
             signing_otp_hash = NULL,
             signing_otp_attempts = 0,
             signing_otp_attempts_total = 0,
             updated_at = v_zeitpunkt AT TIME ZONE 'UTC'
       WHERE vollmacht.id = v_vollmacht.id;
    END IF;
    RETURN FALSE;
  END IF;

  v_stand := v_vollmacht.signing_content_snapshot::jsonb;
  UPDATE public.power_of_attorney vollmacht
     SET status = 'SIGNED',
         signed_at = v_zeitpunkt AT TIME ZONE 'UTC',
         signed_by_ip = p_ip,
         signed_by_user_agent = v_browser,
         signed_content_sha256 = vollmacht.signing_content_sha256,
         signed_document_version_id = vollmacht.signing_document_version_id,
         signing_token_hash = NULL,
         signing_otp_hash = NULL,
         signing_otp_attempts = 0,
         signing_otp_attempts_total = 0,
         updated_at = v_zeitpunkt AT TIME ZONE 'UTC'
   WHERE vollmacht.id = v_vollmacht.id;

  PERFORM app.audit_append(
    v_vollmacht.tenant_id,
    (CASE WHEN v_vollmacht.signer_contact_id IS NULL THEN 'SYSTEM' ELSE 'CLIENT_CONTACT' END)
      ::public.audit_actor_type,
    v_vollmacht.signer_contact_id,
    'poa.sign',
    'power_of_attorney',
    v_vollmacht.id::text,
    NULL,
    jsonb_build_object(
      'signerEmail', v_stand ->> 'signerEmail',
      'signerName', v_stand ->> 'signerName',
      'signedAt', to_char(v_zeitpunkt AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'explicitContentConsent', TRUE,
      'signedContentSha256', encode(v_vollmacht.signing_content_sha256, 'hex'),
      'signedDocumentVersionId', v_vollmacht.signing_document_version_id,
      'signedDocumentSha256', v_stand #>> '{document,sha256}',
      'snapshotSchemaVersion', v_stand -> 'schemaVersion',
      'ip', host(p_ip),
      'userAgent', v_browser),
    p_ip,
    v_browser,
    v_zeitpunkt);
  PERFORM app.poa_signing_notify(v_vollmacht);
  RETURN TRUE;
END;
$function$;

REVOKE ALL ON FUNCTION
  app.poa_signing_notify(public.power_of_attorney),
  app.poa_signing_active_request(text),
  app.poa_signing_submit_code(text, text),
  app.poa_signing_complete(text, text, boolean, inet, text)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.poa_signing_submit_code(text, text),
  app.poa_signing_complete(text, text, boolean, inet, text)
TO taxtronik_app, taxtronik_owner, taxtronik_portal;

COMMIT;
