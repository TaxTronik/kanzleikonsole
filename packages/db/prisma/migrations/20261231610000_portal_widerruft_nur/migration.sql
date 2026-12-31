-- DSGVO-CONSENT-SNAPSHOT-001, ACCESS-TENANT-RLS-001.
--
-- Im Portal widerruft ein angemeldeter Kontakt seine Einwilligung, er erteilt dort keine. Die
-- Datenbank nahm von ihm jeden Stand an: Ein übernommener Portalprozess trug eine Erteilung mit
-- erfundenem Hinweistext ein. Jetzt nimmt der Trigger nur, was revokeOwnConsentAction schreibt: den
-- vollständigen Widerruf des jüngsten Standes, den dieser Kontakt selbst abgegeben hat, mit dessen
-- Hinweistext und Fassung. Auswahl und Freitexte sind leer; es bleiben die Pflichtbestätigungen im
-- Bereich OTHER. Fehlt in einem alten Stand eine Angabe, ergänzt die Anwendung sie beim Lesen mit
-- NULL oder false.
--
-- Der leere Stand steht hier noch einmal. Kommt in server/privacy/consent.ts ein Kanal hinzu,
-- braucht diese Funktion eine Migration; sonst lehnt die Datenbank den Widerruf ab
-- (einstellungen-db.test.ts).
--
-- Entscheidend ist current_user: Der Gastweg des Onboardings erteilt weiter. Er schreibt in einer
-- Funktion mit Rechten ihres Eigentümers (app.gwg_guest_save_consent), Kanzlei und Worker mit ihrer
-- eigenen Rolle.
--
-- Rücknahme: Funktion aus 20261230234900 wiederherstellen.
--
-- Kanonische Quellen (docs/development/kanonische-sql-quellen.md):
--   geändert: functions/app.set_client_consent_time().sql
BEGIN;

CREATE OR REPLACE FUNCTION app.set_client_consent_time()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  vorher record;
BEGIN
  NEW.created_at := clock_timestamp() AT TIME ZONE 'UTC';
  IF current_user = 'taxtronik_portal' THEN
    SELECT stand.* INTO vorher FROM portal.client_consent stand
     WHERE stand.client_id = NEW.client_id ORDER BY stand.created_at DESC LIMIT 1;
    IF (vorher.signed_by_contact = app.current_actor_id()
        AND NEW.is_revocation
        AND NEW.note = 'Widerruf freiwilliger Einwilligungen im Mandantenportal'
        AND NEW.notice_version = vorher.notice_version
        AND NEW.notice_snapshot = vorher.notice_snapshot
        AND jsonb_strip_nulls(NEW.consents) <> jsonb_strip_nulls(vorher.consents)
        AND NEW.consents - 'optionSelections' = '{
              "communication": {"portal": false, "emailTls": false, "emailE2e": false,
                "phone": false, "video": false, "sms": false, "fax": false, "details": ""},
              "marketing": {"emailNewsletter": false, "postal": false, "phone": false,
                "sms": false, "details": ""},
              "thirdParties": [], "specialists": []}'
        AND jsonb_strip_nulls(NEW.consents -> 'optionSelections') = COALESCE((
              SELECT jsonb_agg('{"recommendedSnapshot": false}' || jsonb_strip_nulls(auswahl)
                               ORDER BY folge)
                FROM jsonb_array_elements(vorher.consents -> 'optionSelections')
                     WITH ORDINALITY alt(auswahl, folge)
               WHERE auswahl -> 'requiredSnapshot' = 'true' AND auswahl ->> 'section' = 'OTHER'),
              '[]')) IS NOT TRUE THEN
      RAISE EXCEPTION 'Im Portal lässt sich eine Einwilligung nur widerrufen.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

COMMIT;
