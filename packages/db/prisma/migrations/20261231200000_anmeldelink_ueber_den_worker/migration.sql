-- ACCESS-TENANT-RLS-001: Anmeldung per Link ohne Eigentümerrolle, SMTP und Kontensuche im
-- Portalprozess.
--
-- Der Portalprozess suchte bisher selbst das Konto zur Adresse, speicherte den Token und
-- versendete die Mail. Künftig legt er nur einen Auftrag ab; Kontensuche, Token und Versand
-- gehören dem Worker. Die Einladung aus der Kanzlei geht denselben Weg. Die Funktion des
-- Portals meldet nie zurück, was aus dem Auftrag wurde: Sie sieht kein Konto an, also
-- verrät weder Antwort noch Aufwand eines.
--
-- Beim Einlösen nennt der Prozess nur den Hash des Tokens. Welche Zugänge er öffnet,
-- entscheidet die Datenbank.
BEGIN;

CREATE TYPE public."login_link_request_status" AS ENUM (
  'QUEUED', 'SENDING', 'SENT', 'NOT_ELIGIBLE', 'FAILED'
);

-- Eine Zeile je Adresse und Kanzlei. Sie ist der Auftrag und zugleich die Grenze von einem
-- Link je Minute, gemeinsam für Portal und Kanzlei.
CREATE TABLE public."login_link_request" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "email" public.CITEXT NOT NULL,
  -- Nur bei Aufträgen der Kanzlei: Der Link öffnet dann genau diesen Zugang.
  "contact_id" UUID,
  "return_to" TEXT,
  -- Ohne Client-IP gilt für den Versand eine Obergrenze der ganzen Kanzlei.
  "without_ip" BOOLEAN NOT NULL DEFAULT FALSE,
  "status" public."login_link_request_status" NOT NULL DEFAULT 'QUEUED',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "started_at" TIMESTAMPTZ(3),

  CONSTRAINT "login_link_request_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "login_link_request_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES public."tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "login_link_request_contact_id_fkey"
    FOREIGN KEY ("contact_id") REFERENCES public."client_contact"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "login_link_request_email_check" CHECK (length("email"::text) BETWEEN 3 AND 320),
  CONSTRAINT "login_link_request_return_to_check"
    CHECK (app.interne_adresse('portal', "return_to") AND length("return_to") <= 4500),
  CONSTRAINT "login_link_request_started_check"
    CHECK (("status" = 'QUEUED') = ("started_at" IS NULL))
);

CREATE UNIQUE INDEX "login_link_request_tenant_id_email_key"
  ON public."login_link_request" ("tenant_id", "email");
CREATE INDEX "login_link_request_contact_id_idx" ON public."login_link_request" ("contact_id");
CREATE INDEX "login_link_request_status_created_at_idx"
  ON public."login_link_request" ("status", "created_at");

ALTER TABLE public."login_link_request" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."login_link_request" FORCE ROW LEVEL SECURITY;

CREATE POLICY "login_link_request_admin_system"
  ON public."login_link_request"
  USING (
    "tenant_id" = (SELECT app.current_tenant_id())
    AND (SELECT app.client_scope()) = 'ALL'
  )
  WITH CHECK (
    "tenant_id" = (SELECT app.current_tenant_id())
    AND (SELECT app.client_scope()) = 'ALL'
  );

-- Aufträge entstehen nur über Funktionen, Links stellt nur der Worker aus. Die Kanzlei löscht
-- und entwertet beide beim Anonymisieren eines Kontakts.
REVOKE INSERT, UPDATE ON public."login_link_request" FROM taxtronik_app;
REVOKE INSERT, UPDATE, DELETE ON public."magic_link" FROM taxtronik_app;
GRANT UPDATE ("consumed_at") ON public."magic_link" TO taxtronik_app;

-- Ein Hash öffnet höchstens einen Link.
DROP INDEX public."magic_link_token_hash_idx";
CREATE UNIQUE INDEX "magic_link_token_hash_key" ON public."magic_link" ("token_hash");

-- Baustein, für die Anwendung nicht ausführbar. NULL: Für die Adresse läuft schon ein
-- Auftrag, oder der letzte ist jünger als eine Minute. Ein liegen gebliebener Auftrag wird
-- erneuert, nicht verdoppelt.
CREATE FUNCTION app.login_link_request_open(
  p_tenant_id uuid,
  p_email public.citext,
  p_contact_id uuid,
  p_return_to text,
  p_without_ip boolean
)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  INSERT INTO public.login_link_request AS auftrag
         (tenant_id, email, contact_id, return_to, without_ip)
  VALUES (p_tenant_id, p_email, p_contact_id, p_return_to, p_without_ip)
  ON CONFLICT (tenant_id, email) DO UPDATE
     SET id = gen_random_uuid(),
         contact_id = EXCLUDED.contact_id,
         return_to = EXCLUDED.return_to,
         without_ip = EXCLUDED.without_ip,
         status = 'QUEUED',
         created_at = CURRENT_TIMESTAMP,
         started_at = NULL
   WHERE auftrag.created_at <= CURRENT_TIMESTAMP - interval '60 seconds'
     AND (auftrag.status <> 'SENDING'
          OR auftrag.started_at <= CURRENT_TIMESTAMP - interval '5 minutes')
  RETURNING id
$function$;
REVOKE ALL ON FUNCTION app.login_link_request_open(uuid, public.citext, uuid, text, boolean)
  FROM PUBLIC;

CREATE FUNCTION app.portal_login_link_request(
  p_slug text,
  p_email text,
  p_return_to text,
  p_without_ip boolean
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  -- Prüft auch den leeren Kontext.
  v_tenant_id uuid := app.tenant_id_for_slug(p_slug);
BEGIN
  IF v_tenant_id IS NULL OR p_email IS NULL THEN
    RETURN;
  END IF;
  PERFORM app.login_link_request_open(
    v_tenant_id, p_email::public.citext, NULL, p_return_to, COALESCE(p_without_ip, TRUE)
  );
END;
$function$;
REVOKE ALL ON FUNCTION app.portal_login_link_request(text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_login_link_request(text, text, text, boolean)
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

-- Auftrag der Kanzlei für einen Ansprechpartner. Ohne offenen Zugang entsteht kein Auftrag,
-- damit die Grenze je Adresse nicht für einen Link verbraucht ist, den es nie gab.
CREATE FUNCTION app.login_link_request_for_contact(p_contact_id uuid)
 RETURNS TABLE(outcome text, request_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_email public.citext;
  v_client_id uuid;
  v_open boolean;
BEGIN
  SELECT kontakt.email, kontakt.client_id,
         kontakt.active AND mandant.allow_active AND mandant.anonymized_at IS NULL
           AND mandant.mandate_ended_at IS NULL
    INTO v_email, v_client_id, v_open
    FROM public.client_contact kontakt
    JOIN public.client mandant
      ON mandant.id = kontakt.client_id AND mandant.tenant_id = kontakt.tenant_id
   WHERE kontakt.id = p_contact_id
     AND kontakt.tenant_id = app.current_tenant_id();
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF'
     OR app.notification_staff_can_access_client(
          app.current_tenant_id(), app.current_actor_id(), v_client_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Kein Zugriff auf den Ansprechpartner'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT v_open THEN
    RETURN QUERY SELECT 'NOT_ELIGIBLE'::text, NULL::uuid;
    RETURN;
  END IF;
  request_id := app.login_link_request_open(
    app.current_tenant_id(), v_email, p_contact_id, NULL, FALSE
  );
  outcome := CASE WHEN request_id IS NULL THEN 'RATE_LIMITED' ELSE 'QUEUED' END;
  RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION app.login_link_request_for_contact(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.login_link_request_for_contact(uuid)
  TO taxtronik_app, taxtronik_owner;

-- Stand eines Auftrags der Kanzlei; NULL, wenn es ihn nicht mehr gibt.
CREATE FUNCTION app.login_link_request_status(p_request_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT auftrag.status::text
    FROM public.login_link_request auftrag
    JOIN public.client_contact kontakt
      ON kontakt.id = auftrag.contact_id AND kontakt.tenant_id = auftrag.tenant_id
   WHERE auftrag.id = p_request_id
     AND auftrag.tenant_id = app.current_tenant_id()
     AND app.current_actor_type() = 'STAFF'
     AND app.notification_recipient_has_access(
       auftrag.tenant_id, app.current_actor_id(), kontakt.client_id)
$function$;
REVOKE ALL ON FUNCTION app.login_link_request_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.login_link_request_status(uuid) TO taxtronik_app, taxtronik_owner;

-- Baustein, für die Anwendung nicht ausführbar: die Zugänge, die ein nutzbarer Link öffnet.
-- Dieselben Bedingungen und dieselbe Reihenfolge wie app.portal_profiles().
CREATE FUNCTION app.login_link_profiles(p_link_id uuid)
 RETURNS TABLE(contact_id uuid, client_id uuid, contact_name text, client_name text, email text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT profil.id, profil.client_id, profil.full_name, mandant.name, profil.email::text
    FROM public.magic_link link
    -- citext vergleicht nur mit seinem eigenen Operator ohne Groß- und Kleinschreibung.
    JOIN public.client_contact profil
      ON profil.tenant_id = link.tenant_id AND profil.email OPERATOR(public.=) link.email
    JOIN public.client mandant
      ON mandant.id = profil.client_id AND mandant.tenant_id = profil.tenant_id
   WHERE link.id = p_link_id
     AND (link.contact_id IS NULL OR link.contact_id = profil.id)
     AND profil.active
     AND mandant.allow_active
     AND mandant.anonymized_at IS NULL
     AND mandant.mandate_ended_at IS NULL
   ORDER BY mandant.name, profil.created_at
$function$;
REVOKE ALL ON FUNCTION app.login_link_profiles(uuid) FROM PUBLIC;

-- Auswahl vor dem Einlösen; der Link bleibt gültig.
CREATE FUNCTION app.portal_login_link_profiles(p_token_hash text)
 RETURNS TABLE(contact_id uuid, contact_name text, client_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN QUERY
    SELECT profil.contact_id, profil.contact_name, profil.client_name
      FROM public.magic_link link
      CROSS JOIN LATERAL app.login_link_profiles(link.id) profil
     WHERE p_token_hash ~ '^[0-9a-f]{64}$'
       AND link.token_hash = p_token_hash
       AND link.consumed_at IS NULL
       AND link.expires_at > (statement_timestamp() AT TIME ZONE 'UTC');
END;
$function$;
REVOKE ALL ON FUNCTION app.portal_login_link_profiles(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_login_link_profiles(text)
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

-- Löst den Link genau einmal ein und eröffnet die Sitzung: Ein zweiter Aufruf wartet auf die
-- Zeilensperre und findet den Link dann verbraucht. Stehen mehrere Zugänge zur Wahl und ist
-- keiner genannt, oder gehört der genannte nicht zum Link, bleibt er gültig und das Ergebnis
-- leer. Das Geheimnis der Sitzung gibt es nur in dieser Antwort.
CREATE FUNCTION app.portal_login_link_redeem(p_token_hash text, p_contact_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_link_id uuid;
  v_tenant_id uuid;
  v_contact_id uuid;
  v_email text;
BEGIN
  PERFORM app.assert_empty_context();
  SELECT link.id, link.tenant_id INTO v_link_id, v_tenant_id
    FROM public.magic_link link
   WHERE p_token_hash ~ '^[0-9a-f]{64}$'
     AND link.token_hash = p_token_hash
     AND link.consumed_at IS NULL
     AND link.expires_at > (statement_timestamp() AT TIME ZONE 'UTC')
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT auswahl.contact_id INTO v_contact_id
    FROM (
      SELECT profil.*, count(*) OVER () AS anzahl FROM app.login_link_profiles(v_link_id) profil
    ) auswahl
   WHERE auswahl.contact_id = p_contact_id
      OR (p_contact_id IS NULL AND auswahl.anzahl = 1);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- Erst mit der Sperre steht fest, dass der Zugang noch offen ist.
  PERFORM app.portal_access_lock(v_contact_id);
  SELECT profil.email INTO v_email
    FROM app.login_link_profiles(v_link_id) profil
   WHERE profil.contact_id = v_contact_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  UPDATE public.magic_link link
     SET consumed_at = (statement_timestamp() AT TIME ZONE 'UTC')
   WHERE link.id = v_link_id;
  UPDATE public.client_contact kontakt
     SET last_login_at = (statement_timestamp() AT TIME ZONE 'UTC'),
         updated_at = (statement_timestamp() AT TIME ZONE 'UTC')
   WHERE kontakt.id = v_contact_id;
  PERFORM app.audit_append(v_tenant_id, 'CLIENT_CONTACT', v_contact_id,
    'auth.magic_link.consume', 'client_contact', v_contact_id::text,
    p_after => jsonb_build_object('email', v_email));
  RETURN app.portal_session_issue(v_tenant_id, v_contact_id);
END;
$function$;
REVOKE ALL ON FUNCTION app.portal_login_link_redeem(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_login_link_redeem(text, uuid)
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

-- Der Wechsel gehört zur Sitzung, nicht zum Kontext: Dasselbe Geheimnis öffnet danach das
-- andere Profil. FALSE, wenn es keines dieser Adresse ist oder sein Zugang nicht offen ist.
CREATE FUNCTION app.portal_profile_switch(p_secret text, p_contact_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_kontakt uuid := app.current_actor_id();
  v_client_id uuid;
BEGIN
  -- Vor der Suche: Nur ein Kontakt darf fragen, sonst antwortete die Funktion zu einer
  -- bekannten Kennung anders als zu einer unbekannten.
  PERFORM app.portal_eigener_mandant();
  IF NOT EXISTS (SELECT 1 FROM app.portal_profiles() profil WHERE profil.contact_id = p_contact_id) THEN
    RETURN FALSE;
  END IF;
  -- Erst mit der Sperre steht fest, dass der Zugang noch offen ist.
  PERFORM app.portal_access_lock(p_contact_id);
  SELECT profil.client_id INTO v_client_id
    FROM app.portal_profiles() profil
   WHERE profil.contact_id = p_contact_id;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  UPDATE public.portal_session sitzung
     SET contact_id = p_contact_id
   WHERE sitzung.secret_hash = sha256(convert_to(p_secret, 'UTF8'))
     AND sitzung.contact_id = v_kontakt
     AND sitzung.expires_at > statement_timestamp();
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  UPDATE public.client_contact ziel
     SET last_login_at = (statement_timestamp() AT TIME ZONE 'UTC'),
         updated_at = (statement_timestamp() AT TIME ZONE 'UTC')
   WHERE ziel.id = p_contact_id;
  PERFORM app.audit_append(app.current_tenant_id(), 'CLIENT_CONTACT', v_kontakt,
    'auth.portal.profile.switch', 'client_contact', p_contact_id::text,
    p_after => jsonb_build_object('fromContactId', v_kontakt, 'clientId', v_client_id));
  RETURN TRUE;
END;
$function$;
REVOKE ALL ON FUNCTION app.portal_profile_switch(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_profile_switch(text, uuid)
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

-- Welches Profil derselben Person eine Anforderung öffnet: Der Link aus einer Mail führt sonst
-- im falschen Profil ins Leere. NULL, wenn es keines ist.
CREATE FUNCTION app.portal_request_profile(p_request_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT profil.contact_id
    FROM app.portal_profiles() profil
    JOIN public.request anforderung ON anforderung.client_id = profil.client_id
   -- Fragt zuerst nach dem Zugang; sonst verriete die Ablehnung, dass es die Anforderung gibt.
   WHERE app.portal_eigener_mandant() IS NOT NULL AND anforderung.id = p_request_id
   LIMIT 1
$function$;
REVOKE ALL ON FUNCTION app.portal_request_profile(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_request_profile(uuid)
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

COMMIT;
