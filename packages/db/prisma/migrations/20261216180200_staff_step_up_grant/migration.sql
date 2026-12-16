-- Fachkatalog: FIBU-POST-STEPUP-001
--
-- Quelle: 76ca3380, Migration 20261216140000_staff_step_up_grant (unverändert).
-- Seit F5 (ADR 0016) verbraucht die Konsole die Bestätigung beim Ausstellen der
-- Akteursbestätigung an fibu und schreibt sie als Claim `stp`; die
-- Aktionsschlüssel stehen im vendorten Vertrag (STP_AKTIONEN in
-- @taxtronik/fibu-contract, erneute-anmeldung.ts).
--
-- Erneute Anmeldung vor kritischen Aktionen (Step-up). Eine Zeile ist eine
-- Bestätigung, die eine Mitarbeiterin oder ein Mitarbeiter mit dem eigenen
-- Anmeldeweg (Sicherheitsschlüssel oder TOTP) abgegeben hat:
-- - gebunden an Kanzlei, Person, Sitzung (`session_ref`, SHA-256 über die
--   Sitzungsmerkmale) und genau einen Aktionsschlüssel,
-- - kurzlebig (höchstens 15 Minuten, die Anwendung setzt 5 Minuten),
-- - genau einmal einlösbar: Die kritische Aktion setzt `consumed_at` in ihrer
--   eigenen Transaktion. Rollt sie zurück, bleibt die Bestätigung offen.
-- Die Datenbank erzwingt das zusätzlich zur Anwendung: Die App-Rolle darf
-- nur die eigenen Zeilen sehen und anlegen, `confirmed_at` und `consumed_at`
-- nicht selbst setzen, nichts löschen, und ein Trigger lässt als einzige
-- Änderung das einmalige Einlösen einer noch gültigen Bestätigung zu.
BEGIN;

CREATE TABLE public."staff_step_up_grant" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "staff_user_id" UUID NOT NULL,
  "action" VARCHAR(64) NOT NULL,
  "session_ref" VARCHAR(64) NOT NULL,
  "method" VARCHAR(20) NOT NULL,
  "confirmed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "consumed_at" TIMESTAMPTZ(3),

  CONSTRAINT "staff_step_up_grant_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "staff_step_up_grant_action_check"
    CHECK ("action" ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT "staff_step_up_grant_session_ref_check"
    CHECK ("session_ref" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "staff_step_up_grant_method_check"
    CHECK ("method" IN ('totp', 'security_key', 'dev_skip_totp')),
  CONSTRAINT "staff_step_up_grant_expiry_check"
    CHECK (
      "expires_at" > "confirmed_at"
      AND "expires_at" <= "confirmed_at" + INTERVAL '15 minutes'
    ),
  CONSTRAINT "staff_step_up_grant_consumed_check"
    CHECK ("consumed_at" IS NULL OR "consumed_at" >= "confirmed_at")
);

CREATE INDEX "staff_step_up_grant_lookup_idx"
  ON public."staff_step_up_grant"("tenant_id", "staff_user_id", "session_ref", "action");

ALTER TABLE public."staff_step_up_grant"
  ADD CONSTRAINT "staff_step_up_grant_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES public."tenant"("id")
    ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE public."staff_step_up_grant"
  ADD CONSTRAINT "staff_step_up_grant_tenant_id_staff_user_id_fkey"
    FOREIGN KEY ("tenant_id", "staff_user_id")
    REFERENCES public."staff_user"("tenant_id", "id")
    ON DELETE CASCADE ON UPDATE NO ACTION;

-- Einziger zulässiger Übergang: offen -> eingelöst, solange die Bestätigung
-- gilt. Den Zeitpunkt setzt die Datenbank selbst (Uhr der Datenbank, nicht
-- der Anwendung). Alle anderen Spalten sind unveränderlich.
CREATE OR REPLACE FUNCTION app.staff_step_up_grant_consume_once()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD."consumed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'step-up grant already consumed' USING ERRCODE = '55000';
  END IF;
  IF NEW."consumed_at" IS NULL
     OR NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."staff_user_id" IS DISTINCT FROM OLD."staff_user_id"
     OR NEW."action" IS DISTINCT FROM OLD."action"
     OR NEW."session_ref" IS DISTINCT FROM OLD."session_ref"
     OR NEW."method" IS DISTINCT FROM OLD."method"
     OR NEW."confirmed_at" IS DISTINCT FROM OLD."confirmed_at"
     OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at" THEN
    RAISE EXCEPTION 'step-up grant may only be consumed' USING ERRCODE = '55000';
  END IF;
  IF OLD."expires_at" <= clock_timestamp() THEN
    RAISE EXCEPTION 'step-up grant expired' USING ERRCODE = '55000';
  END IF;
  NEW."consumed_at" := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TRIGGER "staff_step_up_grant_consume_once"
  BEFORE UPDATE ON public."staff_step_up_grant"
  FOR EACH ROW
  EXECUTE FUNCTION app.staff_step_up_grant_consume_once();

-- Fachkatalog: FIBU-POST-STEPUP-001. Eigene Bestätigungen der handelnden
-- Person in der gesetzten Kanzlei; SYSTEM und CLIENT_CONTACT bleiben außen vor.
-- Das Bootstrap vergibt CRUD als Default-Privilege; erst zurücknehmen, dann
-- nur Lesen, Anlegen ohne Zeitstempel und das Einlösen vergeben.
REVOKE ALL ON public."staff_step_up_grant" FROM taxtronik_app;

ALTER TABLE public."staff_step_up_grant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_step_up_grant" FORCE ROW LEVEL SECURITY;

CREATE POLICY "staff_step_up_grant_self"
  ON public."staff_step_up_grant"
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

GRANT SELECT ON public."staff_step_up_grant" TO taxtronik_app;
GRANT INSERT ("tenant_id", "staff_user_id", "action", "session_ref", "method", "expires_at")
  ON public."staff_step_up_grant" TO taxtronik_app;
GRANT UPDATE ("consumed_at") ON public."staff_step_up_grant" TO taxtronik_app;

COMMIT;
