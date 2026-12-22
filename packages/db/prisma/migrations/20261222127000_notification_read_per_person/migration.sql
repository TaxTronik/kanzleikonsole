-- ACCESS-NOTIFICATION-RECIPIENT-001 / ACCESS-TENANT-RLS-001.
--
-- Ein kanzleiweiter Hinweis (staff_id NULL) hatte einen einzigen Lesestand:
-- „Alle gelesen“ oder das Öffnen durch eine Person verbarg ihn vor allen anderen,
-- auch eine Versand-Eskalation, um die sich noch niemand gekümmert hatte.
--
--   * notification_read hält je Person fest, dass sie einen kanzleiweiten Hinweis
--     gelesen hat. notification.read_at schließt ihn weiterhin für alle, sobald der
--     Vorgang erledigt ist. Persönliche Hinweise nutzen nur read_at.
--   * STAFF sieht und ergänzt nur den eigenen Lesestand, und nur zu kanzleiweiten
--     Hinweisen mit aktuellem Zugriff (die Unterabfrage läuft unter der
--     Lese-Policy). Kein Akteur ändert oder löscht Lesestände.
--   * Eine erneute Meldung (created_at wird neu gesetzt) entfernt die Lesestände,
--     der Hinweis ist für alle wieder offen.
--   * Ein Portal-Ereignis ändert einen offenen Hinweis nie. Hat ihn schon jemand
--     gelesen, entsteht wie bisher ein neuer; sonst bliebe es unbemerkt.
--
-- Vor dieser Migration gelesene kanzleiweite Hinweise bleiben geschlossen.
BEGIN;

CREATE TABLE public."notification_read" (
  "tenant_id" UUID NOT NULL,
  "notification_id" UUID NOT NULL,
  "staff_id" UUID NOT NULL,
  "read_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "notification_read_pkey" PRIMARY KEY ("notification_id", "staff_id"),
  CONSTRAINT "notification_read_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES public."tenant"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "notification_read_notification_id_fkey"
    FOREIGN KEY ("notification_id") REFERENCES public."notification"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "notification_read_tenant_id_staff_id_fkey"
    FOREIGN KEY ("tenant_id", "staff_id") REFERENCES public."staff_user"("tenant_id", "id")
    ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE INDEX "notification_read_tenant_id_staff_id_idx"
  ON public."notification_read" ("tenant_id", "staff_id");

-- Das Bootstrap vergibt CRUD als Default-Privilege; erst zurücknehmen, dann nur
-- Lesen und Anlegen ohne Zeitstempel vergeben.
REVOKE ALL ON public."notification_read" FROM taxtronik_app;
GRANT SELECT ON public."notification_read" TO taxtronik_app;
GRANT INSERT ("tenant_id", "notification_id", "staff_id")
  ON public."notification_read" TO taxtronik_app;

ALTER TABLE public."notification_read" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notification_read" FORCE ROW LEVEL SECURITY;

CREATE POLICY "notification_read_self_select"
  ON public."notification_read"
  FOR SELECT
  USING (
    "tenant_id" = app.current_tenant_id()
    AND app.current_actor_type() = 'STAFF'
    AND "staff_id" = app.current_actor_id()
  );

CREATE POLICY "notification_read_self_insert"
  ON public."notification_read"
  FOR INSERT
  WITH CHECK (
    "tenant_id" = app.current_tenant_id()
    AND app.current_actor_type() = 'STAFF'
    AND "staff_id" = app.current_actor_id()
    AND EXISTS (
      SELECT 1
        FROM public."notification" shared
       WHERE shared."id" = "notification_id"
         AND shared."tenant_id" = app.current_tenant_id()
         AND shared."staff_id" IS NULL
    )
  );

CREATE FUNCTION app.notification_forget_reads()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $$
BEGIN
  DELETE FROM public.notification_read WHERE notification_id = NEW.id;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION app.notification_forget_reads() FROM PUBLIC;

CREATE TRIGGER "90_notification_forget_reads"
  AFTER UPDATE OF "created_at" ON public."notification"
  FOR EACH ROW
  WHEN (NEW."staff_id" IS NULL)
  EXECUTE FUNCTION app.notification_forget_reads();

CREATE OR REPLACE FUNCTION app.upsert_client_contact_notification(p_tenant_id uuid, p_client_id uuid, p_staff_id uuid, p_kind public.notification_kind, p_title text, p_body text, p_href text, p_resource_type text, p_resource_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  contact_client_id UUID;
  lock_key TEXT;
  scope RECORD;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
     OR app.current_tenant_id() IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'Nur ein tenantgebundener Portal-Kontakt darf Staff-Notifications erzeugen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- active steuert den Portalzugang. Die Vollmacht wird ohne Portalsitzung über
  -- Signaturlink und Code bestätigt; ihr Hinweis verlangt weiter unten stattdessen
  -- die eigene, soeben unterschriebene Vollmacht.
  SELECT contact."client_id" INTO contact_client_id
    FROM public."client_contact" contact
   WHERE contact."id" = app.current_actor_id()
     AND contact."tenant_id" = p_tenant_id
     AND (contact."active" = TRUE OR p_kind = 'POA_SIGNED')
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aktiver Portal-Kontakt nicht gefunden'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_client_id IS NOT NULL
     AND p_client_id IS DISTINCT FROM contact_client_id THEN
    RAISE EXCEPTION 'Notification-Mandant widerspricht dem Portal-Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Geschlossene Positivliste der heute clientseitig erzeugten Ereignisse.
  -- Neue Portal-Producer müssen bewusst klassifiziert und getestet werden.
  IF NOT (
    (p_kind = 'APPOINTMENT_REQUESTED' AND p_resource_type = 'appointment_request')
    OR (
      p_kind = 'REQUEST_RESPONDED'
      AND p_resource_type IN ('request', 'form_submission')
    )
    OR (
      p_kind = 'CLIENT_MASTER_CHANGE_REQUEST'
      AND p_resource_type = 'client_master_change_request'
    )
    OR (
      p_kind = 'GWG_ONBOARDING_SUBMITTED'
      AND p_resource_type = 'gwg_onboarding_invite'
    )
    OR (p_kind = 'POA_SIGNED' AND p_resource_type = 'power_of_attorney')
  ) THEN
    RAISE EXCEPTION 'Nicht freigegebene Portal-Notification (%:%)',
      p_kind, p_resource_type
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO scope
    FROM app.notification_resource_scope(
      p_tenant_id,
      p_resource_type,
      p_resource_id
    );
  IF NOT scope.resource_is_known
     OR NOT scope.resource_was_found
     OR scope.resolved_client_id IS DISTINCT FROM contact_client_id THEN
    RAISE EXCEPTION 'Notification-Ressource gehört nicht zum Portal-Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Nur die unterzeichnende Person meldet die eigene, in dieser Transaktion oder
  -- zuvor abgeschlossene Vollmacht, und nur an die Person, die sie angelegt hat.
  -- Ist diese inaktiv oder ohne Zugriff auf den Mandanten, tritt eine andere
  -- berechtigte Person oder der kanzleiweite Hinweis an ihre Stelle.
  IF p_kind = 'POA_SIGNED' AND NOT EXISTS (
    SELECT 1
      FROM public."power_of_attorney" poa
     WHERE poa."tenant_id" = p_tenant_id
       AND poa."id" = app.canonical_uuid_or_null(p_resource_id)
       AND poa."signer_contact_id" = app.current_actor_id()
       AND poa."status" = 'SIGNED'
       AND (
         poa."created_by_staff" IS NOT DISTINCT FROM p_staff_id
         OR (
           NOT app.notification_recipient_has_access(
             p_tenant_id, poa."created_by_staff", contact_client_id
           )
           AND (
             p_staff_id IS NULL
             OR app.notification_recipient_has_access(
               p_tenant_id, p_staff_id, contact_client_id
             )
           )
         )
       )
  ) THEN
    RAISE EXCEPTION 'Signaturhinweis nur zur eigenen unterschriebenen Vollmacht'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_staff_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM public."staff_user" staff
     WHERE staff."id" = p_staff_id
       AND staff."tenant_id" = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'Notification-Empfänger gehört nicht zum Tenant-Scope'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  lock_key := 'notify:' || p_tenant_id::TEXT
    || ':' || COALESCE(p_staff_id::TEXT, '')
    || ':' || p_kind::TEXT
    || ':' || COALESCE(p_resource_type, '')
    || ':' || COALESCE(p_resource_id, '');
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(lock_key, 0)
  );

  -- Der Schlüssel beweist keine Provenienz. Eine gleichartige interne
  -- Staff-/System-Notification darf ein Portal-Kontakt deshalb weder ersetzen
  -- noch zeitlich aktualisieren. TRUE ist in beiden Zweigen konstant, damit
  -- die Funktion kein Existenz-Orakel für unsichtbare Hinweise bildet.
  IF EXISTS (
    SELECT 1
      FROM public."notification" notification
     WHERE notification."tenant_id" = p_tenant_id
       AND notification."client_id" = contact_client_id
       AND notification."staff_id" IS NOT DISTINCT FROM p_staff_id
       AND notification."kind" = p_kind
       AND notification."resource_type" IS NOT DISTINCT FROM p_resource_type
       AND notification."resource_id" IS NOT DISTINCT FROM p_resource_id
       AND notification."read_at" IS NULL
       -- Kanzleiweit und schon von jemandem gelesen: Das neue Ereignis braucht
       -- einen neuen Hinweis.
       AND NOT EXISTS (
         SELECT 1
           FROM public."notification_read" seen
          WHERE seen."notification_id" = notification."id"
       )
  ) THEN
    RETURN TRUE;
  END IF;

  INSERT INTO public."notification" (
    "tenant_id",
    "client_id",
    "staff_id",
    "kind",
    "title",
    "body",
    "href",
    "resource_type",
    "resource_id"
  ) VALUES (
    p_tenant_id,
    contact_client_id,
    p_staff_id,
    p_kind,
    p_title,
    p_body,
    p_href,
    p_resource_type,
    p_resource_id
  );
  RETURN TRUE;
END;
$function$;

COMMIT;
