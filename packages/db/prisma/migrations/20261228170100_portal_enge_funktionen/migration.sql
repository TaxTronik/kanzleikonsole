-- ACCESS-TENANT-RLS-001 / ACCESS-NOTIFICATION-RECIPIENT-001 / AUDIT-HASH-CHAIN-001 /
-- CLIENT-ASSISTANCE-001.
--
-- Das Portal las bisher Tabellen der Kanzlei selbst, die mehr tragen, als ein Kontakt
-- wissen darf: staff_user mit Passwort-Hash und TOTP-Geheimnis, tenant_setting mit
-- Zugangsdaten, dazu Rollen, Rechte, Zuständigkeiten, Kontakte anderer Mandanten und das
-- ganze Prüfprotokoll. An ihre Stelle treten Funktionen, die Kanzlei, Akteur und Mandant
-- aus dem Kontext nehmen und nur das Gebrauchte liefern. Die Policies bleiben hier
-- unverändert; am Verhalten ändert sich nichts.
BEGIN;

-- Die unfertige Ausgabe eines Kontakts nimmt der nächste Aufruf wieder auf.
ALTER TABLE public.document DISABLE TRIGGER document_origin_immutable;
UPDATE public.document d
   SET origin = 'PORTAL_ASSISTANCE'
  FROM public.client_assistance_output ausgabe
  JOIN public.document_version fassung ON fassung.id = ausgabe.document_version_id
 WHERE fassung.document_id = d.id
   AND ausgabe.actor_type = 'CLIENT_CONTACT';
ALTER TABLE public.document ENABLE TRIGGER document_origin_immutable;

-- ---------------------------------------------------------------------------
-- Prüfprotokoll
-- ---------------------------------------------------------------------------

-- Immer genau eine Zeile: Ohne Ereignis sind beide Spalten leer. So ist eine leere Kette
-- von einer verborgenen zu unterscheiden, die sonst still neu begänne. Vor dem Aufruf
-- steht die Sperre der Kanzlei (EvidenceService.record) als eigenes Statement, damit
-- diese Abfrage das zuletzt festgeschriebene Ereignis sieht.
CREATE FUNCTION app.audit_chain_head(p_tenant_id uuid)
 RETURNS TABLE(last_id bigint, last_hash bytea)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Anmeldung, Wartung und Worker schreiben über die Owner-Verbindung, teils ohne
  -- Kontext. session_user, weil current_user hier der Eigentümer der Funktion ist.
  IF p_tenant_id IS NULL
     OR (p_tenant_id IS DISTINCT FROM app.current_tenant_id() AND NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles rolle
        WHERE rolle.rolname = session_user AND (rolle.rolsuper OR rolle.rolbypassrls)
     )) THEN
    RAISE EXCEPTION 'Prüfkette gehört nicht zur Kanzlei des Kontexts'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT letztes.id, letztes.this_hash
      FROM (SELECT) AS eine_zeile
      LEFT JOIN LATERAL (
        SELECT ereignis.id, ereignis.this_hash
          FROM public.audit_log ereignis
         WHERE ereignis.tenant_id = p_tenant_id
         ORDER BY ereignis.id DESC
         LIMIT 1
      ) letztes ON TRUE;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Eigener Mandant
-- ---------------------------------------------------------------------------

-- Mandant des Kontakts im Kontext; ohne solchen Kontakt ein Fehler statt eines leeren
-- Ergebnisses, das wie „nichts eingestellt“ oder „niemand zuständig“ aussähe.
-- Die Vollmacht wird ohne Portalsitzung unterschrieben, auch nach Ende des Zugangs
-- (POA-SIGNING-CONFIRMATION-001); dafür p_auch_beendet.
CREATE FUNCTION app.portal_eigener_mandant(p_auch_beendet boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_client_id UUID;
BEGIN
  SELECT kontakt.client_id INTO v_client_id
    FROM public.client_contact kontakt
    JOIN public.client mandant
      ON mandant.id = kontakt.client_id AND mandant.tenant_id = kontakt.tenant_id
   WHERE app.current_actor_type() = 'CLIENT_CONTACT'
     AND kontakt.id = app.current_actor_id()
     AND kontakt.tenant_id = app.current_tenant_id()
     AND (p_auch_beendet OR (
       kontakt.active
       AND mandant.allow_active
       AND mandant.anonymized_at IS NULL
       AND mandant.mandate_ended_at IS NULL
     ));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kein aktiver Portalkontakt im Kontext'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN v_client_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Profile derselben bestätigten Adresse
-- ---------------------------------------------------------------------------

-- Die Adresse stammt aus der eigenen Kontaktzeile, nie vom Aufrufer.
CREATE FUNCTION app.portal_profiles()
 RETURNS TABLE(contact_id uuid, client_id uuid, contact_name text, client_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT profil.id, profil.client_id, profil.full_name, mandant.name
    FROM public.client_contact ich
    -- citext vergleicht nur mit seinem eigenen Operator ohne Groß- und Kleinschreibung.
    JOIN public.client_contact profil
      ON profil.tenant_id = ich.tenant_id AND profil.email OPERATOR(public.=) ich.email
    JOIN public.client mandant
      ON mandant.id = profil.client_id AND mandant.tenant_id = profil.tenant_id
   WHERE ich.id = app.current_actor_id()
     AND ich.client_id = app.portal_eigener_mandant()
     AND profil.active
     AND mandant.allow_active
     AND mandant.anonymized_at IS NULL
     AND mandant.mandate_ended_at IS NULL
   ORDER BY mandant.name, profil.created_at
$function$;

-- Vermerkt die Anmeldung am Zielprofil; keine Zeile, wenn es nicht zur Auswahl gehört.
CREATE FUNCTION app.portal_profile_switch(p_contact_id uuid)
 RETURNS TABLE(contact_id uuid, client_id uuid, contact_name text, client_name text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  UPDATE public.client_contact ziel
     SET last_login_at = (statement_timestamp() AT TIME ZONE 'UTC'),
         updated_at = (statement_timestamp() AT TIME ZONE 'UTC')
    FROM app.portal_profiles() profil
   WHERE ziel.id = p_contact_id
     AND profil.contact_id = ziel.id
  RETURNING profil.contact_id, profil.client_id, profil.contact_name, profil.client_name
$function$;

-- ---------------------------------------------------------------------------
-- Empfänger von Hinweisen
-- ---------------------------------------------------------------------------

-- Für die beiden folgenden Funktionen: ADMIN und PARTNER mit Zugriff auf den Mandanten.
CREATE FUNCTION app.client_management_recipients(p_client_id uuid)
 RETURNS TABLE(staff_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT person.id
    FROM public.staff_user person
   WHERE person.tenant_id = app.current_tenant_id()
     AND EXISTS (
       SELECT 1 FROM public.staff_role rolle
        WHERE rolle.staff_user_id = person.id AND rolle.role IN ('ADMIN', 'PARTNER')
     )
     AND app.notification_recipient_has_access(person.tenant_id, person.id, p_client_id)
   ORDER BY person.id
$function$;

-- Erste besetzte Stufe: die gewünschte oder anlegende Person, die Zuständigen, die
-- Leitung; jeweils nur aktive Personen der Kanzlei mit Zugriff auf den Mandanten. Keine
-- Zeile heißt: niemand davon.
CREATE FUNCTION app.client_event_recipients(p_client_id uuid, p_preferred_staff_id uuid DEFAULT NULL, p_roles public.client_responsibility_role[] DEFAULT NULL)
 RETURNS TABLE(staff_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
BEGIN
  -- Fragebogen und eingehende Mail lösen als Systemprozess aus, alles andere der Kontakt.
  IF app.current_actor_type() IS DISTINCT FROM 'SYSTEM'
     AND app.portal_eigener_mandant(TRUE) IS DISTINCT FROM p_client_id THEN
    RAISE EXCEPTION 'Empfänger nur zum eigenen Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF app.notification_recipient_has_access(v_tenant_id, p_preferred_staff_id, p_client_id) THEN
    RETURN QUERY SELECT p_preferred_staff_id;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT zustaendig.staff_id
      FROM public.client_responsibility zustaendig
     WHERE zustaendig.tenant_id = v_tenant_id
       AND zustaendig.client_id = p_client_id
       AND (p_roles IS NULL OR zustaendig.role = ANY (p_roles))
     GROUP BY zustaendig.staff_id
    HAVING app.notification_recipient_has_access(v_tenant_id, zustaendig.staff_id, p_client_id)
     ORDER BY min(zustaendig.created_at), zustaendig.staff_id;
  IF FOUND THEN RETURN; END IF;

  RETURN QUERY SELECT leitung.staff_id FROM app.client_management_recipients(p_client_id) leitung;
END;
$function$;

-- Neue Mandantenpost (PORTAL-INBOX-SUBMISSION-001): die zugewiesene Person, sonst alle
-- Hauptbearbeiter, jeweils mit dem Recht PORTAL_INBOX_MANAGE oder als Leitung; sonst die
-- Leitung.
CREATE FUNCTION app.portal_inbox_recipients(p_thread_id uuid)
 RETURNS TABLE(staff_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_thread public.portal_inbox_thread;
BEGIN
  SELECT * INTO v_thread
    FROM public.portal_inbox_thread thread
   WHERE thread.id = p_thread_id
     AND thread.tenant_id = app.current_tenant_id()
     AND thread.client_id = app.portal_eigener_mandant();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Nachrichtenverlauf gehört nicht zum eigenen Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
    WITH kandidat AS (
      SELECT v_thread.assigned_staff_id AS id, 1 AS stufe
      UNION ALL
      SELECT zustaendig.staff_id, 2
        FROM public.client_responsibility zustaendig
       WHERE zustaendig.tenant_id = v_thread.tenant_id
         AND zustaendig.client_id = v_thread.client_id
         AND zustaendig.role = 'HAUPTBEARBEITER'
    ), berechtigt AS (
      SELECT kandidat.id, kandidat.stufe
        FROM kandidat
       WHERE (
           EXISTS (
             SELECT 1 FROM public.staff_permission recht
              WHERE recht.staff_user_id = kandidat.id
                AND recht.permission = 'PORTAL_INBOX_MANAGE'
           ) OR EXISTS (
             SELECT 1 FROM public.staff_role rolle
              WHERE rolle.staff_user_id = kandidat.id AND rolle.role IN ('ADMIN', 'PARTNER')
           )
         )
         AND app.notification_recipient_has_access(
               v_thread.tenant_id, kandidat.id, v_thread.client_id)
    )
    SELECT person.id FROM berechtigt person
     WHERE person.stufe = (SELECT min(berechtigt.stufe) FROM berechtigt)
     ORDER BY person.id;
  IF FOUND THEN RETURN; END IF;

  RETURN QUERY
    SELECT leitung.staff_id FROM app.client_management_recipients(v_thread.client_id) leitung;
END;
$function$;

-- Ein Prüferkonto (FIBU_AUDITOR) erhält keinen Hinweis. Den Zugriff beurteilt dieselbe
-- Funktion wie oben statt einer eigenen Abschrift; sonst unverändert.
CREATE OR REPLACE FUNCTION app.interaction_notification_recipients(p_interaction_id uuid)
 RETURNS TABLE(staff_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 WITH context AS (
  SELECT i.* FROM public.client_interaction i JOIN public.client_contact c ON c.id=i.contact_id AND c.active
  WHERE i.id=p_interaction_id AND i.tenant_id=app.current_tenant_id() AND i.contact_id=app.current_actor_id()
    AND app.current_actor_type()='CLIENT_CONTACT' AND c.client_id=i.client_id AND c.tenant_id=i.tenant_id
 ), candidates AS (
  SELECT s.id,
   EXISTS(SELECT 1 FROM public.client_responsibility r WHERE r.tenant_id=i.tenant_id AND r.client_id=i.client_id AND r.staff_id=s.id AND r.role='HAUPTBEARBEITER') AS main,
   s.id=i.created_by_staff AS creator,
   EXISTS(SELECT 1 FROM public.staff_role r WHERE r.staff_user_id=s.id AND r.role IN ('ADMIN','PARTNER')) AS admin
  FROM context i JOIN public.staff_user s ON s.tenant_id=i.tenant_id
  WHERE app.notification_recipient_has_access(i.tenant_id,s.id,i.client_id)
 ) SELECT id FROM candidates WHERE CASE WHEN EXISTS(SELECT 1 FROM candidates WHERE main) THEN main WHEN EXISTS(SELECT 1 FROM candidates WHERE creator) THEN creator ELSE admin END;
$function$;

-- ---------------------------------------------------------------------------
-- Personen der Kanzlei
-- ---------------------------------------------------------------------------

-- Anzeigenamen zu Kennungen aus den eigenen Vorgängen, auch von Ausgeschiedenen.
CREATE FUNCTION app.portal_staff_names(p_staff_ids uuid[])
 RETURNS TABLE(staff_id uuid, full_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT person.id, person.full_name
    FROM public.staff_user person
   WHERE app.portal_eigener_mandant() IS NOT NULL
     AND person.tenant_id = app.current_tenant_id()
     AND person.id = ANY (p_staff_ids)
$function$;

-- Wunschperson einer Terminanfrage: aktive Personen mit Zugriff auf den Mandanten.
CREATE FUNCTION app.portal_staff_options()
 RETURNS TABLE(staff_id uuid, full_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT person.id, person.full_name
    FROM (SELECT app.portal_eigener_mandant() AS client_id) eigener
    JOIN public.staff_user person ON person.tenant_id = app.current_tenant_id()
   WHERE app.notification_recipient_has_access(person.tenant_id, person.id, eigener.client_id)
   ORDER BY person.full_name
$function$;

-- Ansprechpersonen im Tax-CMS: aktive Zuständige, als Berufsträger nur qualifiziert und
-- mit Rolle (TCMS-AKTEUR-001; wie zustaendigePersonenTx für die Kanzlei).
CREATE FUNCTION app.portal_responsible_staff()
 RETURNS TABLE(role public.client_responsibility_role, staff_id uuid, full_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT zustaendig.role, person.id, person.full_name
    FROM public.client_responsibility zustaendig
    JOIN public.staff_user person
      ON person.id = zustaendig.staff_id AND person.tenant_id = zustaendig.tenant_id
   WHERE zustaendig.tenant_id = app.current_tenant_id()
     AND zustaendig.client_id = app.portal_eigener_mandant()
     AND person.active
     AND (
       zustaendig.role = 'HAUPTBEARBEITER'
       OR (
         zustaendig.role = 'BERUFSTRAEGER'
         AND person.is_professional
         AND EXISTS (SELECT 1 FROM public.staff_role rolle WHERE rolle.staff_user_id = person.id)
       )
     )
   ORDER BY zustaendig.created_at, zustaendig.staff_id
$function$;

-- ---------------------------------------------------------------------------
-- Einstellungen
-- ---------------------------------------------------------------------------

-- Dieselbe Tabelle trägt Zugangsdaten. Ein Schlüssel außerhalb der Liste ist ein Fehler:
-- Ohne Zeile gälte im Code die Vorgabe.
CREATE FUNCTION app.portal_settings(p_keys text[])
 RETURNS TABLE(key text, value jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.portal_eigener_mandant(TRUE);
  IF NOT p_keys <@ ARRAY['branding', 'modules', 'portal.features'] THEN
    RAISE EXCEPTION 'Einstellung ist im Portal nicht lesbar'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT einstellung.key, einstellung.value
      FROM public.tenant_setting einstellung
     WHERE einstellung.tenant_id = app.current_tenant_id()
       AND einstellung.key = ANY (p_keys);
END;
$function$;

-- ---------------------------------------------------------------------------
-- Zeilensperren
-- ---------------------------------------------------------------------------

-- SELECT ... FOR UPDATE und FOR SHARE verlangen das Recht zu ändern; ohne es liefern sie
-- ohne Fehler keine Zeile und sperren nichts. Der Kontakt ändert diese Zeilen nie.

-- Reiht Anträge zu denselben Stammdaten hintereinander.
CREATE FUNCTION app.portal_lock_client()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1 FROM public.client mandant
    WHERE mandant.id = app.portal_eigener_mandant() FOR UPDATE;
END;
$function$;

-- Hält den Stand eines Bescheids samt Dokument, während der Kontakt darauf antwortet.
CREATE FUNCTION app.portal_lock_notice(p_interaction_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_document_id UUID;
BEGIN
  SELECT bescheid.document_id INTO v_document_id
    FROM public.client_interaction anfrage
    JOIN public.tax_notice bescheid
      ON bescheid.id = anfrage.source_id
     AND bescheid.tenant_id = anfrage.tenant_id
     AND bescheid.client_id = anfrage.client_id
   WHERE anfrage.id = p_interaction_id
     AND anfrage.kind = 'NOTICE'
     AND anfrage.contact_id = app.current_actor_id()
     AND anfrage.client_id = app.portal_eigener_mandant()
     FOR SHARE OF bescheid;
  PERFORM 1 FROM public.document dokument WHERE dokument.id = v_document_id FOR SHARE;
END;
$function$;

-- Hält ein Dokument des eigenen Mandanten gegen Löschen, neue Fassungen und Vernichtung.
-- Ob es für den Kontakt taugt, prüft der Aufrufer danach mit eigenen Rechten.
CREATE FUNCTION app.portal_lock_document(p_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1 FROM public.document dokument
    WHERE dokument.id = p_document_id
      AND dokument.tenant_id = app.current_tenant_id()
      AND dokument.client_id = app.portal_eigener_mandant()
      FOR NO KEY UPDATE;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Auskünfte zu Dokumenten
-- ---------------------------------------------------------------------------

-- Fassung, die der Unterzeichner laut Versand-Snapshot vor sich hat. Die PDF ist nicht
-- für das Portal freigegeben.
CREATE FUNCTION app.poa_signing_version(p_poa_id uuid)
 RETURNS TABLE(id uuid, document_id uuid, sha256 bytea)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT fassung.id, fassung.document_id, fassung.sha256
    FROM public.power_of_attorney vollmacht
    JOIN public.document_version fassung
      ON fassung.id = vollmacht.signing_document_version_id
     AND fassung.document_id = vollmacht.document_id
   WHERE vollmacht.id = p_poa_id
     AND vollmacht.tenant_id = app.current_tenant_id()
     AND (
       app.current_actor_type() = 'SYSTEM'
       OR (
         app.current_actor_type() = 'CLIENT_CONTACT'
         AND vollmacht.signer_contact_id = app.current_actor_id()
       )
     )
$function$;

-- Steuert, ob die Vorschau eine Vollmacht als PDF zeigt.
CREATE FUNCTION app.portal_document_is_poa(p_document_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.power_of_attorney vollmacht
     WHERE vollmacht.document_id = p_document_id
       AND vollmacht.tenant_id = app.current_tenant_id()
       AND vollmacht.client_id = app.portal_eigener_mandant()
  )
$function$;

REVOKE ALL ON FUNCTION
  app.audit_chain_head(uuid),
  app.portal_eigener_mandant(boolean),
  app.portal_profiles(),
  app.portal_profile_switch(uuid),
  app.client_event_recipients(uuid, uuid, public.client_responsibility_role[]),
  app.client_management_recipients(uuid),
  app.portal_inbox_recipients(uuid),
  app.portal_staff_names(uuid[]),
  app.portal_staff_options(),
  app.portal_responsible_staff(),
  app.portal_settings(text[]),
  app.portal_lock_client(),
  app.portal_lock_notice(uuid),
  app.portal_lock_document(uuid),
  app.poa_signing_version(uuid),
  app.portal_document_is_poa(uuid)
  FROM PUBLIC;
-- Ohne portal_eigener_mandant und client_management_recipients: Sie werden nur aus den
-- übrigen Funktionen aufgerufen, mit den Rechten des Eigentümers.
GRANT EXECUTE ON FUNCTION
  app.audit_chain_head(uuid),
  app.portal_profiles(),
  app.portal_profile_switch(uuid),
  app.client_event_recipients(uuid, uuid, public.client_responsibility_role[]),
  app.portal_inbox_recipients(uuid),
  app.portal_staff_names(uuid[]),
  app.portal_staff_options(),
  app.portal_responsible_staff(),
  app.portal_settings(text[]),
  app.portal_lock_client(),
  app.portal_lock_notice(uuid),
  app.portal_lock_document(uuid),
  app.poa_signing_version(uuid),
  app.portal_document_is_poa(uuid)
  TO taxtronik_app, taxtronik_owner;

COMMIT;
