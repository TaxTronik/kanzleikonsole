-- Fachkatalog: ELSTER-PRIVACY-NOTICE-001
--
-- Kenntnisnahme des Datenschutzhinweises der Finanzverwaltung vor der ersten
-- Nutzung der ELSTER-Funktionen (docs/development/eric-integration.md,
-- Abschnitt 2: einmalige, je Mitarbeiterin oder Mitarbeiter bestätigte
-- Kenntnisnahme, Bestätigung als Audit-Ereignis in der Hash-Kette).
--
-- Eine Zeile ist eine Bestätigung einer Person für genau eine Fassung des
-- Hinweises (SHA-256 über den angezeigten Text). Ändert sich der Text, ist
-- eine neue Bestätigung nötig. Den Zeitpunkt setzt die Datenbank. Die
-- App-Rolle darf nur eigene Zeilen sehen und anlegen, nichts ändern und nichts
-- löschen; ein Trigger sperrt Änderungen und Löschen zusätzlich.
BEGIN;

CREATE TABLE public."elster_privacy_acknowledgement" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "staff_user_id" UUID NOT NULL,
  "notice_sha256" CHAR(64) NOT NULL,
  "acknowledged_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "elster_privacy_acknowledgement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "elster_privacy_acknowledgement_sha256_check"
    CHECK ("notice_sha256" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "elster_privacy_acknowledgement_staff_notice_key"
  ON public."elster_privacy_acknowledgement"("tenant_id", "staff_user_id", "notice_sha256");

ALTER TABLE public."elster_privacy_acknowledgement"
  ADD CONSTRAINT "elster_privacy_acknowledgement_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES public."tenant"("id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE public."elster_privacy_acknowledgement"
  ADD CONSTRAINT "elster_privacy_acknowledgement_tenant_id_staff_user_id_fkey"
    FOREIGN KEY ("tenant_id", "staff_user_id")
    REFERENCES public."staff_user"("tenant_id", "id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Nachweis: Zeitpunkt aus der Uhr der Datenbank, danach unveränderlich.
CREATE OR REPLACE FUNCTION app.elster_privacy_acknowledgement_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW."acknowledged_at" := clock_timestamp();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ELSTER privacy acknowledgements are immutable' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "elster_privacy_acknowledgement_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON public."elster_privacy_acknowledgement"
  FOR EACH ROW
  EXECUTE FUNCTION app.elster_privacy_acknowledgement_guard();

-- Eigene Bestätigungen der handelnden Person in der gesetzten Kanzlei;
-- SYSTEM und CLIENT_CONTACT bleiben außen vor. Das Bootstrap vergibt CRUD als
-- Default-Privilege; erst zurücknehmen, dann nur Lesen und Anlegen vergeben.
REVOKE ALL ON public."elster_privacy_acknowledgement" FROM taxtronik_app;

ALTER TABLE public."elster_privacy_acknowledgement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."elster_privacy_acknowledgement" FORCE ROW LEVEL SECURITY;

CREATE POLICY "elster_privacy_acknowledgement_self"
  ON public."elster_privacy_acknowledgement"
  FOR ALL
  USING (
    "tenant_id" = app.current_tenant_id()
    AND app.current_actor_type() = 'STAFF'
    AND "staff_user_id" = app.current_actor_id()
  )
  WITH CHECK (
    "tenant_id" = app.current_tenant_id()
    AND app.current_actor_type() = 'STAFF'
    AND "staff_user_id" = app.current_actor_id()
  );

GRANT SELECT ON public."elster_privacy_acknowledgement" TO taxtronik_app;
GRANT INSERT ("tenant_id", "staff_user_id", "notice_sha256")
  ON public."elster_privacy_acknowledgement" TO taxtronik_app;

COMMIT;
