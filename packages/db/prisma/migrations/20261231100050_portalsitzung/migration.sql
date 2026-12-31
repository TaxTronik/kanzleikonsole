-- ACCESS-TENANT-RLS-001: Wer im Portal handelt, weist die Datenbank selbst aus.
--
-- Bisher nannte der Portalprozess Kanzlei und Kontakt in seinem Kontext, und die Datenbank
-- glaubte ihm. Eine Kennung aus einer Adresse, einem Protokoll oder einem Ausführungsplan
-- genügte, um als dieser Kontakt zu handeln. Jetzt stellt die Datenbank beim Anmelden ein
-- zufälliges Geheimnis aus und merkt sich nur dessen Hash. Der Prozess nennt das Geheimnis
-- (app.portal_session); Kanzlei und Kontakt folgen daraus.
--
-- session_user und nicht current_user, weil current_user in einer SECURITY-DEFINER-Funktion
-- deren Eigentümer ist. Für taxtronik, taxtronik_owner und taxtronik_app ändert sich nichts.
BEGIN;

CREATE TABLE public.portal_session (
  secret_hash bytea NOT NULL,
  tenant_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  -- Der Kontakt, der den Anmeldelink eingelöst hat; contact_id folgt dem Profilwechsel.
  origin_contact_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz(3) NOT NULL,
  CONSTRAINT portal_session_pkey PRIMARY KEY (secret_hash),
  CONSTRAINT portal_session_tenant_id_fkey FOREIGN KEY (tenant_id)
    REFERENCES public.tenant(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT portal_session_contact_id_fkey FOREIGN KEY (contact_id)
    REFERENCES public.client_contact(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT portal_session_origin_contact_id_fkey FOREIGN KEY (origin_contact_id)
    REFERENCES public.client_contact(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT portal_session_secret_hash_check CHECK (octet_length(secret_hash) = 32),
  CONSTRAINT portal_session_expires_at_check CHECK (expires_at > created_at)
);
CREATE INDEX portal_session_tenant_id_idx ON public.portal_session (tenant_id);
CREATE INDEX portal_session_contact_id_idx ON public.portal_session (contact_id);
CREATE INDEX portal_session_origin_contact_id_idx ON public.portal_session (origin_contact_id);

-- Keine Anwendungsrolle erreicht die Tabelle selbst, nur die Funktionen.
ALTER TABLE public.portal_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_session FORCE ROW LEVEL SECURITY;
CREATE POLICY portal_session_closed ON public.portal_session
  FOR ALL TO PUBLIC USING (FALSE) WITH CHECK (FALSE);
REVOKE ALL ON public.portal_session FROM PUBLIC, taxtronik_app;

-- Kanzlei und Kontakt zum Geheimnis der laufenden Transaktion; keine Zeile ohne gültige
-- Sitzung. Je Anweisung neu gelesen: Ein gemerktes Ergebnis könnte der Prozess fälschen. ROWS 1,
-- weil der Planer sonst 1.000 Zeilen erwartet und Verknüpfungen ganze Tabellen lesen.
CREATE FUNCTION app.portal_session_current()
 RETURNS TABLE(tenant_id uuid, contact_id uuid)
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER ROWS 1
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  RETURN QUERY
    SELECT sitzung.tenant_id, sitzung.contact_id
      FROM public.portal_session sitzung
     WHERE sitzung.secret_hash =
             sha256(convert_to(current_setting('app.portal_session', TRUE), 'UTF8'))
       AND sitzung.expires_at > statement_timestamp();
END;
$function$;

-- Ohne Sitzung gilt die genannte Kanzlei weiter: Anmeldung und Einladungslinks brauchen sie,
-- und für einen Gast öffnet keine Policy etwas.
CREATE OR REPLACE FUNCTION app.current_tenant_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_kanzlei uuid;
BEGIN
  IF session_user = 'taxtronik_portal' THEN
    SELECT sitzung.tenant_id INTO v_kanzlei FROM app.portal_session_current() sitzung;
    IF FOUND THEN RETURN v_kanzlei; END IF;
  END IF;
  RETURN nullif(current_setting('app.current_tenant_id', TRUE), '')::uuid;
END;
$function$;

CREATE OR REPLACE FUNCTION app.current_actor_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF session_user = 'taxtronik_portal' THEN
    RETURN (SELECT sitzung.contact_id FROM app.portal_session_current() sitzung);
  END IF;
  RETURN nullif(current_setting('app.current_actor_id', TRUE), '')::uuid;
END;
$function$;

CREATE OR REPLACE FUNCTION app.contact_open_client_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid;
  kontakt uuid;
BEGIN
  IF session_user = 'taxtronik_portal' THEN
    SELECT sitzung.tenant_id, sitzung.contact_id INTO kanzlei, kontakt
      FROM app.portal_session_current() sitzung;
  ELSIF app.current_actor_type() = 'CLIENT_CONTACT' THEN
    kanzlei := nullif(current_setting('app.current_tenant_id', TRUE), '')::uuid;
    kontakt := nullif(current_setting('app.current_actor_id', TRUE), '')::uuid;
  END IF;
  IF kontakt IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN (
    SELECT client.id
      FROM public.client_contact contact
      JOIN public.client client ON client.id = contact.client_id
     WHERE contact.id = kontakt
       AND contact.tenant_id = kanzlei
       AND contact.active
       AND client.tenant_id = kanzlei
       AND client.allow_active
       AND client.mandate_ended_at IS NULL
       AND client.anonymized_at IS NULL
  );
END;
$function$;

-- Hält den Zugang eines Kontakts bis zum Ende der Transaktion fest. Sperrt die Kanzlei ihn
-- gleichzeitig, wartet sie und beendet danach auch die eben entstandene Sitzung.
CREATE FUNCTION app.portal_access_lock(p_contact_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT FROM public.client_contact kontakt
    JOIN public.client mandant ON mandant.id = kontakt.client_id
   WHERE kontakt.id = p_contact_id
     FOR SHARE
$function$;

-- Baustein der Anmeldung: Geheimnis einer neuen Sitzung. Wer den Kontakt ausweist, prüft die
-- aufrufende Funktion. 24 Stunden ab der Anmeldung, auch über Profilwechsel hinweg.
CREATE FUNCTION app.portal_session_issue(p_tenant_id uuid, p_contact_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_geheimnis text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
BEGIN
  -- Abgelaufene Sitzungen räumt die nächste Anmeldung weg; eine gerade gesperrte die übernächste.
  DELETE FROM public.portal_session
   WHERE secret_hash IN (
     SELECT alt.secret_hash FROM public.portal_session alt
      WHERE alt.expires_at <= statement_timestamp()
        FOR UPDATE SKIP LOCKED);
  INSERT INTO public.portal_session (secret_hash, tenant_id, contact_id, origin_contact_id, expires_at)
  VALUES (sha256(convert_to(v_geheimnis, 'UTF8')), p_tenant_id, p_contact_id, p_contact_id,
          CURRENT_TIMESTAMP + interval '24 hours');
  RETURN v_geheimnis;
END;
$function$;

-- Nimmt eine Sitzung für die laufende Transaktion auf und sagt, wem sie gehört. client_id ist
-- leer, wenn der Zugang nicht offen ist.
CREATE FUNCTION app.portal_session_open(p_secret text)
 RETURNS TABLE(tenant_id uuid, contact_id uuid, client_id uuid, email text, full_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER ROWS 1
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM set_config('app.portal_session', COALESCE(p_secret, ''), TRUE);
  RETURN QUERY
    SELECT kontakt.tenant_id, kontakt.id, mandant.id, kontakt.email::text, kontakt.full_name
      FROM app.portal_session_current() sitzung
      JOIN public.client_contact kontakt
        ON kontakt.id = sitzung.contact_id AND kontakt.tenant_id = sitzung.tenant_id
      LEFT JOIN public.client mandant
        ON mandant.id = kontakt.client_id
       AND mandant.tenant_id = kontakt.tenant_id
       AND kontakt.active
       AND mandant.allow_active
       AND mandant.mandate_ended_at IS NULL
       AND mandant.anonymized_at IS NULL;
END;
$function$;

-- Abmelden beendet alle Sitzungen des Kontakts, der sich angemeldet hat. Eine Sitzung, die
-- nicht mehr gilt, beendet keine andere.
CREATE FUNCTION app.portal_session_end(p_secret text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  DELETE FROM public.portal_session offen
   USING public.portal_session meine
   WHERE meine.secret_hash = sha256(convert_to(p_secret, 'UTF8'))
     AND meine.expires_at > statement_timestamp()
     AND meine.origin_contact_id IN (offen.origin_contact_id, offen.contact_id)
$function$;

-- Schließt ein Zugang oder wechselt die Adresse, mit der er bestätigt wurde, enden seine
-- Sitzungen in derselben Transaktion, gleich wer die Änderung schreibt.
CREATE FUNCTION app.end_portal_sessions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  DELETE FROM public.portal_session sitzung
   USING public.client_contact kontakt
   WHERE kontakt.id IN (sitzung.contact_id, sitzung.origin_contact_id)
     AND CASE TG_TABLE_NAME WHEN 'client' THEN kontakt.client_id ELSE kontakt.id END = NEW.id;
  RETURN NULL;
END;
$function$;
CREATE TRIGGER client_contact_portal_sessions
  AFTER UPDATE OF active, email, client_id ON public.client_contact
  FOR EACH ROW
  WHEN (OLD.active AND NOT NEW.active
        OR lower(OLD.email::text) IS DISTINCT FROM lower(NEW.email::text)
        OR OLD.client_id IS DISTINCT FROM NEW.client_id)
  EXECUTE FUNCTION app.end_portal_sessions();
CREATE TRIGGER client_portal_sessions
  AFTER UPDATE OF allow_active, mandate_ended_at, anonymized_at ON public.client
  FOR EACH ROW
  WHEN (OLD.allow_active AND NOT NEW.allow_active
        OR OLD.mandate_ended_at IS NULL AND NEW.mandate_ended_at IS NOT NULL
        OR OLD.anonymized_at IS NULL AND NEW.anonymized_at IS NOT NULL)
  EXECUTE FUNCTION app.end_portal_sessions();

REVOKE ALL ON FUNCTION
  app.portal_session_current(),
  app.portal_access_lock(uuid),
  app.portal_session_issue(uuid, uuid),
  app.portal_session_open(text),
  app.portal_session_end(text),
  app.end_portal_sessions()
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_session_open(text), app.portal_session_end(text)
  TO taxtronik_portal;

-- Der nachgeholte Widerruf in Redis entfällt: Sitzungen enden mit der Deaktivierung.
DROP INDEX public.client_portal_session_revocation_pending_idx;
ALTER TABLE public.client DROP COLUMN portal_session_revocation_pending_at;

COMMIT;
