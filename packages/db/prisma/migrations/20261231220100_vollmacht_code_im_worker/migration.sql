-- POA-SIGNING-CONFIRMATION-001, ACCESS-TENANT-RLS-001: Den Bestätigungscode erzeugt und
-- versendet der Worker.
--
-- Bisher würfelte der Webprozess den Code, speicherte seinen Hash und rief den Mailserver auf.
-- Ein übernommener Portalprozess hätte ihn damit ohne das Postfach der unterzeichnenden Person
-- gekannt. Jetzt vermerkt das Portal nur die Anforderung und liest ihren Stand. Beide
-- Obergrenzen (drei in 15 Minuten, zehn je Link) zählt die Datenbank.
BEGIN;

CREATE TYPE public.poa_signing_code_status AS ENUM (
  'REQUESTED', 'SENDING', 'SENT', 'UNCERTAIN', 'FAILED'
);

-- Eine Zeile je angefordertem Code. Der Code selbst steht nirgends; sein Hash, der Ablauf und
-- die Zähler bleiben an der Vollmacht. Sechs Stellen sind aus einem bloßen Hash in einer Million
-- Versuchen errechnet, und die Zeile der Vollmacht liest die Kanzlei: Ein übernommener
-- Kanzleiprozess hätte damit für den Mandanten unterschreiben können. In den Hash geht deshalb
-- der Zufallswert code_salt ein, den nur die Funktionen lesen. attempt_* hält die gezählten Eingaben zu diesem Code
-- (20261231220200). Zeilen ohne Personenbezug; der Worker löscht sie nach dem Ablauf des Links.
CREATE TABLE public.poa_signing_code (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  poa_id uuid NOT NULL,
  token_hash text NOT NULL,
  code_salt uuid NOT NULL DEFAULT gen_random_uuid(),
  status public.poa_signing_code_status NOT NULL DEFAULT 'REQUESTED',
  requested_at timestamptz(6) NOT NULL,
  issued_at timestamptz(6),
  finished_at timestamptz(6),
  attempt_hashes text[] NOT NULL DEFAULT '{}',
  attempt_transactions bigint[] NOT NULL DEFAULT '{}',
  CONSTRAINT poa_signing_code_pkey PRIMARY KEY (id),
  CONSTRAINT poa_signing_code_tenant_id_fkey FOREIGN KEY (tenant_id)
    REFERENCES public.tenant(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT poa_signing_code_poa_id_fkey FOREIGN KEY (poa_id)
    REFERENCES public.power_of_attorney(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT poa_signing_code_token_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT poa_signing_code_status_check CHECK (
    (issued_at IS NULL) = (status = 'REQUESTED')
    AND (finished_at IS NULL) = (status IN ('REQUESTED', 'SENDING'))
  ),
  CONSTRAINT poa_signing_code_attempts_check CHECK (
    cardinality(attempt_hashes) = cardinality(attempt_transactions)
    AND cardinality(attempt_hashes) <= 5
  )
);
CREATE INDEX poa_signing_code_token_hash_requested_at_idx
  ON public.poa_signing_code (token_hash, requested_at);
CREATE INDEX poa_signing_code_tenant_id_idx ON public.poa_signing_code (tenant_id);
CREATE INDEX poa_signing_code_poa_id_idx ON public.poa_signing_code (poa_id);

-- Die Anwendung erreicht die Tabelle nur über die Funktionen.
ALTER TABLE public.poa_signing_code ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poa_signing_code FORCE ROW LEVEL SECURITY;
CREATE POLICY poa_signing_code_closed ON public.poa_signing_code
  FOR ALL TO PUBLIC USING (FALSE) WITH CHECK (FALSE);
REVOKE ALL ON public.poa_signing_code FROM PUBLIC, taxtronik_app;

-- Der gespeicherte Wert zum Code einer Anforderung.
CREATE FUNCTION app.poa_signing_code_hash(p_request_id uuid, p_code_hash text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT encode(sha256(convert_to(anforderung.code_salt::text || ':' || p_code_hash, 'UTF8')), 'hex')
    FROM public.poa_signing_code anforderung
   WHERE anforderung.id = p_request_id
$function$;

-- Gültige Vollmacht zum Link, gegen gleichzeitige Codes, Eingaben, Widerruf und neuen Versand
-- gesperrt. Die Sperre zuerst, die Prüfung in einer eigenen Anweisung: Sie sieht damit auch, was
-- während des Wartens geschrieben wurde.
CREATE FUNCTION app.poa_signing_lock(p_token_hash text)
RETURNS SETOF public.power_of_attorney
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1
     FROM public.power_of_attorney vollmacht
    WHERE vollmacht.signing_token_hash = p_token_hash
      AND vollmacht.status = 'SENT'
      FOR UPDATE;
  RETURN QUERY SELECT * FROM app.poa_signing_current(p_token_hash);
END;
$function$;

-- Ergebnis: Kennung der Anforderung; sonst WAIT mit Wartezeit oder LINK_LIMIT. Keine Zeile heißt,
-- dass der Link nichts öffnet.
CREATE FUNCTION app.poa_signing_request_code(p_token_hash text)
RETURNS TABLE(request_id uuid, denied text, wait_seconds integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_vollmacht public.power_of_attorney;
  v_jetzt timestamptz;
  v_drittletzte timestamptz;
BEGIN
  SELECT * INTO v_vollmacht FROM app.poa_signing_lock(p_token_hash);
  -- Nach fünf Eingaben zum selben Code ist der Link verbraucht, auch wenn der Aufrufer das
  -- Ergebnis der letzten nicht mehr abgeholt hat.
  IF NOT FOUND OR v_vollmacht.signing_otp_attempts >= 5
     OR v_vollmacht.signing_otp_attempts_total >= 15 THEN
    RETURN;
  END IF;
  v_jetzt := clock_timestamp();

  -- Jede Anforderung zählt, auch eine gescheiterte.
  SELECT anforderung.requested_at INTO v_drittletzte
    FROM public.poa_signing_code anforderung
   WHERE anforderung.token_hash = p_token_hash
     AND anforderung.requested_at > v_jetzt - INTERVAL '15 minutes'
   ORDER BY anforderung.requested_at DESC
  OFFSET 2 LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT NULL::uuid, 'WAIT', GREATEST(1, ceil(extract(
      epoch FROM v_drittletzte + INTERVAL '15 minutes' - v_jetzt)))::integer;
    RETURN;
  END IF;

  -- Über die ganze Gültigkeit des Links. Ein sicher gescheiterter Versand zählt nicht, eine nie
  -- ausgeführte Anforderung auch nicht: Eine Störung machte den Link sonst unbrauchbar.
  IF (SELECT count(*)
        FROM public.poa_signing_code anforderung
       WHERE anforderung.token_hash = p_token_hash
         AND (anforderung.status IN ('SENDING', 'SENT', 'UNCERTAIN')
              OR (anforderung.status = 'REQUESTED'
                  AND anforderung.requested_at > v_jetzt - INTERVAL '2 minutes'))) >= 10 THEN
    RETURN QUERY SELECT NULL::uuid, 'LINK_LIMIT', NULL::integer;
    RETURN;
  END IF;

  RETURN QUERY
    INSERT INTO public.poa_signing_code (tenant_id, poa_id, token_hash, requested_at)
    VALUES (v_vollmacht.tenant_id, v_vollmacht.id, p_token_hash, v_jetzt)
    RETURNING id, NULL::text, NULL::integer;
END;
$function$;

-- Stand der eigenen Anforderung für die Unterschriftsseite.
CREATE FUNCTION app.poa_signing_code_status(p_token_hash text, p_request_id uuid)
RETURNS public.poa_signing_code_status
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT anforderung.status
    FROM public.poa_signing_code anforderung
   WHERE anforderung.id = p_request_id
     AND anforderung.token_hash = p_token_hash
$function$;

-- Der Worker übernimmt die Anforderung und hinterlegt den Hash seines Codes; die Ausgabe ist der
-- Mailauftrag. Keine Zeile heißt: schon übernommen, älter als zwei Minuten (dann wartet niemand
-- mehr darauf) oder der Link gilt nicht mehr. Der neue Code beginnt mit null Fehlversuchen, der
-- Gesamtzähler des Links läuft weiter.
CREATE FUNCTION app.poa_signing_issue_code(p_request_id uuid, p_code_hash text)
RETURNS TABLE(
  tenant_id uuid,
  client_id uuid,
  subject text,
  signer_name text,
  signer_email text,
  valid_minutes integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  c_minuten CONSTANT integer := 10;
  v_vollmacht public.power_of_attorney;
  v_stand jsonb;
  v_jetzt timestamptz;
BEGIN
  IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Hash des Bestätigungscodes fehlt' USING ERRCODE = 'check_violation';
  END IF;
  SELECT gesperrt.* INTO v_vollmacht
    FROM public.poa_signing_code anforderung
   CROSS JOIN LATERAL app.poa_signing_lock(anforderung.token_hash) gesperrt
   WHERE anforderung.id = p_request_id AND anforderung.poa_id = gesperrt.id;
  IF NOT FOUND OR v_vollmacht.signing_otp_attempts >= 5
     OR v_vollmacht.signing_otp_attempts_total >= 15 THEN
    RETURN;
  END IF;
  v_jetzt := clock_timestamp();

  UPDATE public.poa_signing_code anforderung
     SET status = 'SENDING', issued_at = v_jetzt
   WHERE anforderung.id = p_request_id
     AND anforderung.status = 'REQUESTED'
     AND anforderung.requested_at > v_jetzt - INTERVAL '2 minutes';
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.power_of_attorney vollmacht
     SET signing_otp_hash = app.poa_signing_code_hash(p_request_id, p_code_hash),
         signing_otp_expires_at = (v_jetzt AT TIME ZONE 'UTC') + make_interval(mins => c_minuten),
         signing_otp_attempts = 0,
         updated_at = v_jetzt AT TIME ZONE 'UTC'
   WHERE vollmacht.id = v_vollmacht.id;

  v_stand := v_vollmacht.signing_content_snapshot::jsonb;
  RETURN QUERY SELECT v_vollmacht.tenant_id, v_vollmacht.client_id, v_stand ->> 'subject',
                      v_stand ->> 'signerName', v_stand ->> 'signerEmail', c_minuten;
END;
$function$;

-- Ergebnis des Versands. Nach einem sicheren Fehlschlag gilt der Code nicht; hat ihn inzwischen
-- eine neuere Anforderung ersetzt, bleibt deren Code.
CREATE FUNCTION app.poa_signing_finish_code(
  p_request_id uuid,
  p_code_hash text,
  p_status public.poa_signing_code_status
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_poa_id uuid;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('SENT', 'UNCERTAIN', 'FAILED') THEN
    RAISE EXCEPTION 'Unbekanntes Ergebnis des Codeversands' USING ERRCODE = 'check_violation';
  END IF;
  -- Dieselbe Reihenfolge wie überall: erst die Vollmacht, dann die Anforderung.
  SELECT vollmacht.id INTO v_poa_id
    FROM public.power_of_attorney vollmacht
   WHERE vollmacht.id = (SELECT anforderung.poa_id FROM public.poa_signing_code anforderung
                          WHERE anforderung.id = p_request_id)
     FOR UPDATE;
  UPDATE public.poa_signing_code anforderung
     SET status = p_status, finished_at = clock_timestamp()
   WHERE anforderung.id = p_request_id AND anforderung.status = 'SENDING';
  IF NOT FOUND OR p_status <> 'FAILED' THEN RETURN; END IF;
  UPDATE public.power_of_attorney vollmacht
     SET signing_otp_hash = NULL,
         signing_otp_expires_at = NULL,
         updated_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE vollmacht.id = v_poa_id
     AND vollmacht.status = 'SENT'
     AND vollmacht.signing_otp_hash = app.poa_signing_code_hash(p_request_id, p_code_hash);
END;
$function$;

REVOKE ALL ON FUNCTION
  app.poa_signing_code_hash(uuid, text),
  app.poa_signing_lock(text),
  app.poa_signing_request_code(text),
  app.poa_signing_code_status(text, uuid),
  app.poa_signing_issue_code(uuid, text),
  app.poa_signing_finish_code(uuid, text, public.poa_signing_code_status)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.poa_signing_request_code(text),
  app.poa_signing_code_status(text, uuid)
TO taxtronik_app, taxtronik_owner, taxtronik_portal;
-- Wer den Hash hinterlegt, kennt den Code: nur der Worker über die Owner-Rolle, kein Webprozess.
GRANT EXECUTE ON FUNCTION
  app.poa_signing_issue_code(uuid, text),
  app.poa_signing_finish_code(uuid, text, public.poa_signing_code_status)
TO taxtronik_owner;

COMMIT;
