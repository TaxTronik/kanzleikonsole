-- Fachkatalog: FIBU-ELSTER-USTVA-001 (ungeprüfter Entwurf), ACCESS-TENANT-RLS-001
--
-- fibu-Anbindung F5 (ADR 0016, Entscheidung 5; Entscheidung mit F3b vom
-- 2026-12-16): fibu hält keine Steuernummer. Beim Eröffnen eines
-- ELSTER-Vorgangs schickt die Konsole nur die Betriebsart; fibu führt Vorgang
-- und Status zum Voranmeldungs-Snapshot. Die Momentaufnahme der Übermittlung
-- hält die Konsole in diesem Übermittlungsprotokoll, mit Prüfeintrag in
-- derselben Transaktion (packages/db/src/elster-uebermittlung.ts). Die
-- Übermittlung selbst (packages/elster) und die Oberfläche folgen in F6.
--
-- elster_uebermittlung: Momentaufnahme je fibu-Vorgang – Mandant,
-- Steuerverbindung (client_tax_registration wie elster_kontoabfrage),
-- Steuernummer im 13-stelligen ELSTER-Format, Testmerker (genau im
-- Testversand), Betriebsart, Vorgangs-ID von fibu (je Tenant eindeutig),
-- Abgabe und Snapshot in fibu, Art und Zeitraum der Anmeldung, SHA-256 der
-- Kennzahlen (wie von fibu geliefert), anfordernde Person, Zeitpunkt aus der
-- Uhr der Datenbank. Die Momentaufnahme ist unveränderlich: Der Guard prüft
-- beim Anlegen, dass die Steuerverbindung aktiv ist und genau diese
-- Steuernummer trägt und dass die handelnde Person die anfordernde ist; jede
-- Änderung und jedes Löschen weist er ab (außer in der Kaskade des Tenants).
-- Die Betriebsart PRODUCTION kennt das Schema wie fibu, ist aber wie dort per
-- CHECK gesperrt: Der Vertrag sieht keine Echtübermittlung vor
-- (FIBU-ELSTER-USTVA-001); aufheben nur per Migration mit Freigabenachweis.
--
-- elster_uebermittlung_ereignis: Ergebnisse als nur anfügbare Ereignisse
-- statt einmal setzbarer Spalten (Entscheidung F5): Die App-Rolle erhält auf
-- beiden Tabellen kein UPDATE und kein DELETE; jedes Ereignis trägt eigenen
-- Zeitpunkt, eigene Person und eigenen Prüfeintrag. Je Übermittlung höchstens
-- ein ERGEBNIS (Antwort der ELSTER-Schnittstelle: Status, Rückgabecode,
-- Meldung, Transferkennung genau bei TRANSMITTED) und höchstens eine
-- Rückmeldung an fibu (FIBU_GEMELDET: ANGENOMMEN oder ABGELEHNT), diese erst
-- nach dem Ergebnis. Status und Betriebsart passen zusammen (VALIDATED nur
-- bei VALIDATE, TRANSMITTED und REJECTED nur bei TEST/PRODUCTION).
--
-- RLS: Tenant und Mandantenzugriff der handelnden Person
-- (app.notification_staff_can_access_client) oder SYSTEM; Portal-Kontakte
-- sehen nichts. Mandantenpaar über app.enforce_tenant_client_pair_integrity.
--
-- Erzeugt aus den kanonischen Quellen unter packages/db/prisma/sql
-- (docs/development/kanonische-sql-quellen.md), Tabellen, Indizes, CHECKs und
-- Grants ergänzt:
--   neu:      functions/app.guard_elster_uebermittlung().sql
--   neu:      functions/app.guard_elster_uebermittlung_ereignis().sql
--   neu:      policies/elster_uebermittlung.elster_uebermittlung_access.sql
--   neu:      policies/elster_uebermittlung_ereignis.elster_uebermittlung_ereignis_access.sql
--   neu:      triggers/elster_uebermittlung.00_tenant_client_pair_integrity.sql
--   neu:      triggers/elster_uebermittlung.elster_uebermittlung_guard.sql
--   neu:      triggers/elster_uebermittlung_ereignis.00_tenant_client_pair_integrity.sql
--   neu:      triggers/elster_uebermittlung_ereignis.elster_uebermittlung_ereignis_guard.sql
BEGIN;

CREATE TABLE public."elster_uebermittlung" (
  "id"                  UUID           NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id"           UUID           NOT NULL,
  "client_id"           UUID           NOT NULL,
  "tax_registration_id" UUID           NOT NULL,
  "tax_number_snapshot" TEXT           NOT NULL,
  "testmerker"          TEXT,
  "mode"                TEXT           NOT NULL,
  "fibu_vorgang_id"     UUID           NOT NULL,
  "fibu_abgabe_id"      UUID           NOT NULL,
  "fibu_snapshot_id"    UUID           NOT NULL,
  "anmeldungsart"       TEXT           NOT NULL,
  "zeitraum"            TEXT           NOT NULL,
  "payload_sha256"      TEXT           NOT NULL,
  "requested_by"        UUID           NOT NULL,
  "created_at"          TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "elster_uebermittlung_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "elster_uebermittlung_mode_check"
    CHECK ("mode" IN ('VALIDATE', 'TEST', 'PRODUCTION')),
  -- Keine Echtübermittlung bis zur fachlichen Freigabe (FIBU-ELSTER-USTVA-001,
  -- wie fibu_elster_submission_no_production in fibu).
  CONSTRAINT "elster_uebermittlung_no_production" CHECK ("mode" <> 'PRODUCTION'),
  CONSTRAINT "elster_uebermittlung_tax_number_check"
    CHECK ("tax_number_snapshot" ~ '^[0-9]{4}0[0-9]{8}$'),
  CONSTRAINT "elster_uebermittlung_testmerker_check" CHECK (
    ("mode" = 'TEST') = ("testmerker" IS NOT NULL)
    AND ("testmerker" IS NULL OR "testmerker" ~ '^[0-9]{9}$')
  ),
  CONSTRAINT "elster_uebermittlung_anmeldungsart_check"
    CHECK ("anmeldungsart" IN ('VAT_ADVANCE', 'VAT_SPECIAL_PREPAYMENT')),
  CONSTRAINT "elster_uebermittlung_zeitraum_check"
    CHECK ("zeitraum" ~ '^[0-9]{4}(-Q[1-4]|-(0[1-9]|1[0-2]))?$'),
  CONSTRAINT "elster_uebermittlung_payload_sha256_check"
    CHECK ("payload_sha256" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "elster_uebermittlung_tenant_fibu_vorgang_key"
  ON public."elster_uebermittlung"("tenant_id", "fibu_vorgang_id");
CREATE UNIQUE INDEX "elster_uebermittlung_tenant_client_id_key"
  ON public."elster_uebermittlung"("tenant_id", "client_id", "id");
CREATE INDEX "elster_uebermittlung_tenant_client_created_idx"
  ON public."elster_uebermittlung"("tenant_id", "client_id", "created_at");
CREATE INDEX "elster_uebermittlung_tax_registration_idx"
  ON public."elster_uebermittlung"("tenant_id", "client_id", "tax_registration_id");
CREATE INDEX "elster_uebermittlung_requested_by_idx"
  ON public."elster_uebermittlung"("tenant_id", "requested_by");

ALTER TABLE public."elster_uebermittlung" ADD CONSTRAINT "elster_uebermittlung_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES public."tenant"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public."elster_uebermittlung" ADD CONSTRAINT "elster_uebermittlung_tax_registration_fkey"
  FOREIGN KEY ("tenant_id", "client_id", "tax_registration_id")
  REFERENCES public."client_tax_registration"("tenant_id", "client_id", "id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE public."elster_uebermittlung" ADD CONSTRAINT "elster_uebermittlung_requested_by_fkey"
  FOREIGN KEY ("tenant_id", "requested_by") REFERENCES public."staff_user"("tenant_id", "id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE TABLE public."elster_uebermittlung_ereignis" (
  "id"               UUID           NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id"        UUID           NOT NULL,
  "client_id"        UUID           NOT NULL,
  "uebermittlung_id" UUID           NOT NULL,
  "art"              TEXT           NOT NULL,
  "status"           TEXT           NOT NULL,
  "return_code"      INTEGER,
  "meldung"          TEXT,
  "transfer_kennung" TEXT,
  "erfasst_von"      UUID           NOT NULL,
  "erfasst_am"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "elster_uebermittlung_ereignis_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "elster_uebermittlung_ereignis_art_check"
    CHECK ("art" IN ('ERGEBNIS', 'FIBU_GEMELDET')),
  -- ERGEBNIS: Status wie ELSTER_ERGEBNISSE im Vertrag von fibu; FIBU_GEMELDET:
  -- Antwort von fibu auf die Rückmeldung (ABGELEHNT = 409 VORGANG_ABGESCHLOSSEN).
  CONSTRAINT "elster_uebermittlung_ereignis_status_check" CHECK (
    ("art" = 'ERGEBNIS'
      AND "status" IN ('VALIDATED', 'INVALID', 'TRANSMITTED', 'REJECTED', 'FAILED'))
    OR ("art" = 'FIBU_GEMELDET' AND "status" IN ('ANGENOMMEN', 'ABGELEHNT'))
  ),
  -- Rückgabecode, Meldung und Transferkennung nur am Ergebnis; die
  -- Transferkennung genau bei TRANSMITTED (Übermittlung an die Clearingstelle).
  CONSTRAINT "elster_uebermittlung_ereignis_felder_check" CHECK (
    ("art" = 'ERGEBNIS' OR ("return_code" IS NULL AND "meldung" IS NULL
                            AND "transfer_kennung" IS NULL))
    AND (("art" = 'ERGEBNIS' AND "status" = 'TRANSMITTED') = ("transfer_kennung" IS NOT NULL))
    AND ("transfer_kennung" IS NULL OR "transfer_kennung" ~ '^[[:graph:]]{1,100}$')
    AND ("meldung" IS NULL OR length("meldung") <= 4000)
  )
);

CREATE UNIQUE INDEX "elster_uebermittlung_ereignis_art_key"
  ON public."elster_uebermittlung_ereignis"("uebermittlung_id", "art");
CREATE INDEX "elster_uebermittlung_ereignis_tenant_client_idx"
  ON public."elster_uebermittlung_ereignis"("tenant_id", "client_id", "uebermittlung_id");
CREATE INDEX "elster_uebermittlung_ereignis_erfasst_von_idx"
  ON public."elster_uebermittlung_ereignis"("tenant_id", "erfasst_von");

ALTER TABLE public."elster_uebermittlung_ereignis" ADD CONSTRAINT "elster_uebermittlung_ereignis_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES public."tenant"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE public."elster_uebermittlung_ereignis" ADD CONSTRAINT "elster_uebermittlung_ereignis_uebermittlung_fkey"
  FOREIGN KEY ("tenant_id", "client_id", "uebermittlung_id")
  REFERENCES public."elster_uebermittlung"("tenant_id", "client_id", "id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE OR REPLACE FUNCTION app.guard_elster_uebermittlung()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-ELSTER-USTVA-001 (fibu-Anbindung F5, Entscheidung mit F3b): Die
  -- Momentaufnahme einer Übermittlung entsteht genau einmal und bleibt
  -- unverändert. Beim Anlegen: handelnde Person ist die anfordernde (STAFF),
  -- die Steuerverbindung gehört zum Mandanten, ist nicht archiviert und trägt
  -- genau diese Steuernummer (geteilt gesperrt bis zum Commit). Zeitpunkt aus
  -- der Uhr der Datenbank. Ändern und Löschen sind für jede Rolle gesperrt;
  -- nur die Kaskade beim Löschen des Tenants (Tenant nicht mehr sichtbar)
  -- entfernt Zeilen.
  IF TG_OP = 'INSERT' THEN
    IF app.current_tenant_id() IS DISTINCT FROM NEW.tenant_id
       OR app.current_actor_type() IS DISTINCT FROM 'STAFF'
       OR app.current_actor_id() IS DISTINCT FROM NEW.requested_by THEN
      RAISE EXCEPTION 'elster_uebermittlung: nur die anfordernde Person im eigenen Tenant'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM 1
       FROM public.client_tax_registration r
      WHERE r.id = NEW.tax_registration_id
        AND r.tenant_id = NEW.tenant_id
        AND r.client_id = NEW.client_id
        AND r.archived_at IS NULL
        AND r.number_elster = NEW.tax_number_snapshot
        FOR SHARE OF r;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'elster_uebermittlung: Steuerverbindung nicht aktiv oder Steuernummer abweichend'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := clock_timestamp();
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.tenant t WHERE t.id = OLD.tenant_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'elster_uebermittlung: das Übermittlungsprotokoll wird nie gelöscht'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RAISE EXCEPTION 'elster_uebermittlung: die Momentaufnahme ist unveränderlich'
    USING ERRCODE = 'restrict_violation';
END
$function$;

CREATE OR REPLACE FUNCTION app.guard_elster_uebermittlung_ereignis()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  betriebsart TEXT;
BEGIN
  -- FIBU-ELSTER-USTVA-001 (fibu-Anbindung F5): Ergebnisse einer Übermittlung
  -- sind nur anfügbar. Beim Anlegen: handelnde Person ist die erfassende
  -- (STAFF oder SYSTEM mit eigener Akteurs-ID), die Rückmeldung an fibu folgt
  -- dem Ergebnis, der Status passt zur Betriebsart der Momentaufnahme.
  -- Zeitpunkt aus der Uhr der Datenbank. Ändern und Löschen sind für jede
  -- Rolle gesperrt (außer in der Kaskade des Tenants).
  IF TG_OP = 'INSERT' THEN
    IF app.current_tenant_id() IS DISTINCT FROM NEW.tenant_id
       OR app.current_actor_type() IS NULL
       OR app.current_actor_type() NOT IN ('STAFF', 'SYSTEM')
       OR app.current_actor_id() IS DISTINCT FROM NEW.erfasst_von THEN
      RAISE EXCEPTION 'elster_uebermittlung_ereignis: nur die erfassende Person bzw. der Systemakteur im eigenen Tenant'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- Ohne Sperre: Die Momentaufnahme ist unveränderlich und wird nie
    -- gelöscht (die App-Rolle hat auch kein UPDATE, das FOR SHARE bräuchte);
    -- parallele Ereignisse derselben Art scheitern am eindeutigen Index. Unter
    -- RLS sieht der Guard nur Übermittlungen mit Mandantenzugriff.
    SELECT u.mode
      INTO betriebsart
      FROM public.elster_uebermittlung u
     WHERE u.id = NEW.uebermittlung_id
       AND u.tenant_id = NEW.tenant_id
       AND u.client_id = NEW.client_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'elster_uebermittlung_ereignis: Übermittlung dieses Mandanten nicht gefunden'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.art = 'ERGEBNIS'
       AND ((NEW.status = 'VALIDATED' AND betriebsart <> 'VALIDATE')
            OR (NEW.status IN ('TRANSMITTED', 'REJECTED') AND betriebsart = 'VALIDATE')) THEN
      RAISE EXCEPTION 'elster_uebermittlung_ereignis: Status passt nicht zur Betriebsart'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.art = 'FIBU_GEMELDET' AND NOT EXISTS (
      SELECT 1
        FROM public.elster_uebermittlung_ereignis e
       WHERE e.uebermittlung_id = NEW.uebermittlung_id
         AND e.art = 'ERGEBNIS'
    ) THEN
      RAISE EXCEPTION 'elster_uebermittlung_ereignis: Rückmeldung an fibu erst nach dem Ergebnis'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.erfasst_am := clock_timestamp();
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.tenant t WHERE t.id = OLD.tenant_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'elster_uebermittlung_ereignis: Ereignisse werden nie gelöscht'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RAISE EXCEPTION 'elster_uebermittlung_ereignis: Ereignisse sind unveränderlich'
    USING ERRCODE = 'restrict_violation';
END
$function$;

CREATE TRIGGER "00_tenant_client_pair_integrity" BEFORE INSERT OR UPDATE OF tenant_id, client_id ON public.elster_uebermittlung FOR EACH ROW EXECUTE FUNCTION app.enforce_tenant_client_pair_integrity();

CREATE TRIGGER elster_uebermittlung_guard BEFORE INSERT OR DELETE OR UPDATE ON public.elster_uebermittlung FOR EACH ROW EXECUTE FUNCTION app.guard_elster_uebermittlung();

CREATE TRIGGER "00_tenant_client_pair_integrity" BEFORE INSERT OR UPDATE OF tenant_id, client_id ON public.elster_uebermittlung_ereignis FOR EACH ROW EXECUTE FUNCTION app.enforce_tenant_client_pair_integrity();

CREATE TRIGGER elster_uebermittlung_ereignis_guard BEFORE INSERT OR DELETE OR UPDATE ON public.elster_uebermittlung_ereignis FOR EACH ROW EXECUTE FUNCTION app.guard_elster_uebermittlung_ereignis();

ALTER TABLE public."elster_uebermittlung" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."elster_uebermittlung" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."elster_uebermittlung_ereignis" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."elster_uebermittlung_ereignis" FORCE ROW LEVEL SECURITY;

-- Kanzleiintern: Tenant und Mandantenzugriff der handelnden Person oder der
-- Systemkontext des Tenants; Portal-Kontakte sehen das Protokoll nicht.
CREATE POLICY elster_uebermittlung_access ON public.elster_uebermittlung
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND ((app.current_actor_type() = 'SYSTEM'::text) OR ((app.current_actor_type() = 'STAFF'::text) AND app.notification_staff_can_access_client(tenant_id, app.current_actor_id(), client_id)))))
  WITH CHECK (((tenant_id = app.current_tenant_id()) AND ((app.current_actor_type() = 'SYSTEM'::text) OR ((app.current_actor_type() = 'STAFF'::text) AND app.notification_staff_can_access_client(tenant_id, app.current_actor_id(), client_id)))));

CREATE POLICY elster_uebermittlung_ereignis_access ON public.elster_uebermittlung_ereignis
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (((tenant_id = app.current_tenant_id()) AND ((app.current_actor_type() = 'SYSTEM'::text) OR ((app.current_actor_type() = 'STAFF'::text) AND app.notification_staff_can_access_client(tenant_id, app.current_actor_id(), client_id)))))
  WITH CHECK (((tenant_id = app.current_tenant_id()) AND ((app.current_actor_type() = 'SYSTEM'::text) OR ((app.current_actor_type() = 'STAFF'::text) AND app.notification_staff_can_access_client(tenant_id, app.current_actor_id(), client_id)))));

-- Nur anlegen und lesen: kein UPDATE und kein DELETE für die App-Rolle
-- (die Default-Privilegien vergeben sonst beides).
REVOKE ALL ON public."elster_uebermittlung" FROM PUBLIC, taxtronik_app;
REVOKE ALL ON public."elster_uebermittlung_ereignis" FROM PUBLIC, taxtronik_app;
GRANT SELECT, INSERT ON public."elster_uebermittlung" TO taxtronik_app;
GRANT SELECT, INSERT ON public."elster_uebermittlung_ereignis" TO taxtronik_app;

COMMIT;
